import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { Money } from "@shared/money";
import type { Locations } from "@shared/locations";
import type { FreeDeliveryTerms } from "@shared/discounts";
import type { CreatedQuotation, CreateQuotationError, CreateQuotationInput } from "@core/src/features/delivery-settings/application/create-quotation";
import type { DeliveryExtraFee, DeliveryOptionId, DeliveryPayment } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { DeliverySettings } from "@core/src/features/delivery-settings/domain/delivery-settings";
import type { ChatQuote } from "@core/src/features/delivery-settings/domain/chat-quote";
import type { QuotedDeliveryRate } from "@core/src/features/delivery-settings/domain/quotation";
import { agencyChoices, type TotaledRate } from "@core/src/features/delivery-settings/domain/agency-choices";

/** `withZone` is the seller's quotation read by a client that shows discounts; `withDispatch`, a client that reads dispatch days. */
export function toRateContract(quoted: QuotedDeliveryRate, locations: Locations, { withZone, withDispatch }: Readonly<{ withZone: boolean; withDispatch: boolean }>) {
  const { rate, name, zoneName, zoneId } = quoted;
  const common = { id: rate.id, optionId: rate.optionId, name, zoneName, price: rate.price, deliveryPayment: rate.deliveryPayment, extraFee: rate.extraFee,
    ...withZone ? { zoneId } : {},
    ...withDispatch ? { dispatch: quoted.dispatch && { days: [...quoted.dispatch.days], transitDays: quoted.dispatch.transitDays } } : {} };
  return "agencies" in quoted
    ? { ...common, method: "agency" as const, ...withDispatch ? { level: quoted.level } : {}, agencies: quoted.agencies.map(({ agency, courier }) => ({ id: agency.id, name: agency.name, address: agency.address,
      location: locations.deliveryDistrict(agency.districtCode), courier: { id: courier.id, name: courier.name } })) }
    : { ...common, method: "home" as const };
}

/** The order discounts capability: what a rate would charge and total, by the same rule as assigning it. */
export type PreviewOrderTotal = (order: Readonly<{ products: Money; savings: Money; kept?: FreeDeliveryTerms | null; offers?: readonly FreeDeliveryTerms[] }>,
  rate: Readonly<{ price: Money | null; deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null; zoneId?: string | null }>) =>
  Result<Readonly<{ deliveryCharge: Money; total: Money; freeDelivery?: FreeDeliveryTerms | null; savings?: Money }>, Readonly<{ message: string }>>;
/** The products after the order discount, what is already saved on them, the free delivery the order already has and the active ones. */
export type QuotedOrder = Readonly<{ products: Money; savings: Money; kept?: FreeDeliveryTerms | null; offers: readonly FreeDeliveryTerms[] }>;

/** Each rate with the order total it would produce. A rate whose total cannot be computed is null. */
export function totalQuotedRates(rates: CreatedQuotation["rates"], locations: Locations, order: QuotedOrder, previewOrderTotal: PreviewOrderTotal,
  { withDispatch, withSavings = false }: Readonly<{ withDispatch: boolean; withSavings?: boolean }>) {
  return rates.map((quoted) => {
    const { rate, zoneId } = quoted;
    const preview = previewOrderTotal(order, { price: rate.price, deliveryPayment: rate.deliveryPayment, extraFee: rate.extraFee, zoneId });
    return preview.success ? { ...toRateContract(quoted, locations, { withZone: false, withDispatch }), orderTotal: preview.data.total, deliveryCharge: preview.data.deliveryCharge,
      ...withSavings && preview.data.savings && preview.data.savings.amount > 0 ? { savings: preview.data.savings } : {} } : null;
  });
}

export type QuoteForChatInput = CreateQuotationInput & Readonly<{ companyId: CompanyId; products: Money; kept?: FreeDeliveryTerms | null }>;
export type { ChatQuote };
export type QuoteForChatError = CreateQuotationError | Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_QUOTED_TOTAL"; message: string }>;
export type QuoteForChatDependencies = Readonly<{
  createQuotation: (input: CreateQuotationInput) => Promise<Result<CreatedQuotation, CreateQuotationError>>;
  getStoreSettings: (companyId: CompanyId) => Promise<Result<DeliverySettings, QuoteForChatError | Readonly<{ code: string; message: string }>>>;
  activeFreeDeliveries: (companyId: CompanyId) => Promise<Result<readonly FreeDeliveryTerms[], Readonly<{ message: string }>>>;
  previewOrderTotal: PreviewOrderTotal;
}>;

/** Every rate has its total and every agency its place; anything else is a catalog or a price the checkout could not show either. */
const isTotaled = (rate: ReturnType<typeof totalQuotedRates>[number]): rate is NonNullable<typeof rate> & TotaledRate =>
  rate !== null && (rate.method === "home" || rate.agencies.every((agency) => agency.location !== null));

const unavailable = (message: string) => ({ success: false as const, error: { code: "PERSISTENCE_UNAVAILABLE" as const, message } });

/** What delivering these products to a district would cost, as the checkout offers it: home options, agencies and pickup, each with its total. */
export async function quoteForChat(input: QuoteForChatInput, deps: QuoteForChatDependencies): Promise<Result<ChatQuote, QuoteForChatError>> {
  const { products, kept, ...destination } = input;
  const quoted = await deps.createQuotation(destination);
  if (!quoted.success) return quoted;
  const offers = await deps.activeFreeDeliveries(input.companyId);
  if (!offers.success) return unavailable(offers.error.message);
  const settings = await deps.getStoreSettings(input.companyId);
  if (!settings.success) return unavailable(settings.error.message);
  // The chat says totals and never savings.
  const order = { products, savings: { amount: 0, currency: products.currency }, kept, offers: offers.data };
  const { locations } = quoted.data;
  const totaled = totalQuotedRates(quoted.data.rates, locations, order, deps.previewOrderTotal, { withDispatch: true });
  const rates = totaled.filter(isTotaled);
  if (rates.length !== totaled.length) return { success: false, error: { code: "INVALID_QUOTED_TOTAL", message: "Invalid quoted rate" } };
  const { store } = settings.data;
  let pickup: ChatQuote["pickup"] = null;
  if (store.enabled && store.pickupPoint) {
    const preview = deps.previewOrderTotal(order, { price: { amount: 0, currency: products.currency }, deliveryPayment: "prepaid", extraFee: null, zoneId: null });
    if (!preview.success) return { success: false, error: { code: "INVALID_QUOTED_TOTAL", message: preview.error.message } };
    pickup = { pickupPoint: store.pickupPoint, total: preview.data.total };
  }
  // Apart from the rates, which the checkout reads too.
  const freeDeliveryOfRate = new Map(quoted.data.rates.flatMap(({ rate, zoneId }) => {
    const preview = deps.previewOrderTotal(order, { price: rate.price, deliveryPayment: rate.deliveryPayment, extraFee: rate.extraFee, zoneId });
    return preview.success && preview.data.freeDelivery ? [[rate.id, preview.data.freeDelivery] as const] : [];
  }));
  const optionsOfAgency = new Map<string, DeliveryOptionId[]>();
  for (const quotedRate of quoted.data.rates) {
    if (!("agencies" in quotedRate)) continue;
    for (const { agency } of quotedRate.agencies) optionsOfAgency.set(agency.id, [...optionsOfAgency.get(agency.id) ?? [], quotedRate.rate.optionId]);
  }
  return ok({ optionsOfAgency, freeDeliveryOfRate, quotationId: quoted.data.quotation.id, locations, home: rates.filter((rate) => rate.method === "home"), agencies: agencyChoices(rates),
    optionOfRate: new Map(quoted.data.rates.map(({ rate }) => [rate.id, rate.optionId])), pickup });
}
