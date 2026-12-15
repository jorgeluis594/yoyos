import { z } from "zod";
import { walletProviderFitsMethod, walletProviderSchema, type WalletProvider } from "@shared/wallet-providers";
import { getPeruDistrict } from "@shared/peru-geography";
import { currencies } from "@shared/money";
import { add, multiply, subtract, type Money } from "@shared/money";
import { checkPaymentAmount } from "@shared/orders-payment";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { dispatchDateSchema, orderCustomerInputSchema, type OrderCustomerInputJson } from "@shared/contracts/orders";
import type { CustomerDocument } from "@mobile/features/customers/domain/customer";
import type { OrderBilling } from "@shared/orders-billing";
import { normalizeDecimalInput } from "@mobile/shared/decimal-input";
import { resolveLineUnitPrice, type VariantPricing } from "@shared/volume-prices";

export type OrderDraftItem = Readonly<{
  variantId: string;
  productName: string;
  variantAttributes: Readonly<Record<string, string>>;
  sku: string | null;
  /** The unit price for `quantity`: the tier price when the variant has tiers (an estimate, core decides). */
  shownUnitPrice: Money;
  /** What the variant costs now; with it, a quantity change shows the resolved unit price. */
  pricing?: VariantPricing;
  shownStock: number;
  quantity: number;
}>;

/** The picker's variant as pricing: sale price and tiers, in the product's currency. */
export function catalogVariantPricing(currency: Money["currency"], variant: Readonly<{ price: number; volumePrices: readonly Readonly<{ minQuantity: number; unitPrice: number }>[] }>): VariantPricing {
  return { salePrice: { amount: variant.price, currency },
    volumePrices: variant.volumePrices.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: { amount: tier.unitPrice, currency } })) };
}

/** A new draft line for `quantity`, priced by the volume price rule. */
export function newDraftItem(base: Omit<OrderDraftItem, "shownUnitPrice" | "pricing">, pricing: VariantPricing): OrderDraftItem {
  return { ...base, pricing, shownUnitPrice: resolveLineUnitPrice({ kind: "new", pricing }, base.quantity) };
}

/** What a payment is recorded with: a method of the company's list (its name is kept to label the row, never sent), or the country catalog when the list is known empty. */
export type PaymentSelection =
  | Readonly<{ paymentMethodId: string; methodName?: string; method?: undefined; walletProvider?: undefined }>
  | Readonly<{ method: "digital_wallet" | "bank_transfer"; walletProvider?: WalletProvider; paymentMethodId?: undefined; methodName?: undefined }>;
export type DraftPayment = Readonly<{ paymentId: string; amount: string; deductStockIfPartial: boolean }> & PaymentSelection;
/** The customer of a sale being built: one the seller picked (the order copies its name and phone and takes its last billing) or a typed one that core resolves when the sale is saved. */
export type DraftCustomer =
  | Readonly<{ kind: "picked"; customerId: string; name: string; phone: string; document: CustomerDocument | null; lastBilling: OrderBilling | null }>
  | Readonly<{ kind: "new"; name: string; phone: string; document: CustomerDocument | null }>;

/** What the sale sends for its customer. */
export const customerInputOf = (customer: DraftCustomer): OrderCustomerInputJson => customer.kind === "picked"
  ? { customerId: customer.customerId, name: customer.name, phone: customer.phone }
  : { name: customer.name, phone: customer.phone, ...(customer.document ? { document: customer.document } : {}) };

/** The draft customer of a saved request; a picked one keeps no document or billing there, the card shows name and phone. */
export const draftCustomerOf = (input: OrderCustomerInputJson): DraftCustomer => "customerId" in input
  ? { kind: "picked", customerId: input.customerId, name: input.name, phone: input.phone, document: null, lastBilling: null }
  : { kind: "new", name: input.name, phone: input.phone, document: input.document ?? null };
type DraftOptions = Readonly<{ customer?: DraftCustomer; payments?: readonly DraftPayment[]; ratedDelivery?: RatedDeliveryAssignment; deliverImmediately?: boolean; shipImmediately?: boolean; scheduledDispatchDate?: string }>;
const identity = z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("absent") }),
  z.strictObject({ kind: z.literal("document"), documentType: z.enum(["national_id", "passport", "foreign_id"]), document: z.string().trim().min(1) })]);
const recipient = z.strictObject({ name: z.string().trim().min(1), phone: z.string().trim().min(1), identity });
const districtCode = z.string().refine(code => !!getPeruDistrict(code));
export const ratedDeliveryAssignmentSchema = z.strictObject({
  // null: the seller saw a rate without price (paid at destination); it adds nothing to the total.
  expectedPrice: z.strictObject({ amount: z.number().finite().nonnegative().refine(value => /^\d+(?:\.\d{1,2})?$/.test(String(value))), currency: z.enum(currencies) }).nullable(),
  delivery: z.discriminatedUnion("method", [
    z.strictObject({ method: z.literal("store"), recipient }),
    z.strictObject({ method: z.literal("home"), recipient, rateId: z.uuid(), destination: z.strictObject({
      districtCode, address: z.string().trim().min(1).max(500), instructions: z.string().trim().max(1000).nullable(),
    }) }),
    z.strictObject({ method: z.literal("agency"), recipient: recipient.extend({ identity: identity.options[1] }), rateId: z.uuid(), districtCode, agencyId: z.uuid() }),
  ]),
}).refine(value => value.delivery.method === "store" ? value.expectedPrice?.amount === 0 : value.expectedPrice === null || value.expectedPrice.currency === "PEN");
export type RatedDeliveryAssignment = z.infer<typeof ratedDeliveryAssignmentSchema>;
const draftAmount = z.strictObject({ amount: z.number().finite().positive().refine(value => /^\d+(?:\.\d{1,2})?$/.test(String(value))), currency: z.enum(currencies) });
const submissionPayment = z.union([
  z.strictObject({ paymentId: z.uuid(), amount: draftAmount, paymentMethodId: z.uuid(), deductStockIfPartial: z.boolean() }),
  z.strictObject({ paymentId: z.uuid(), amount: draftAmount, method: z.enum(["digital_wallet", "bank_transfer"]), walletProvider: walletProviderSchema.optional(), deductStockIfPartial: z.boolean() })
    .refine(walletProviderFitsMethod),
]);
const submissionSchema = z.strictObject({ id: z.uuid(), customer: orderCustomerInputSchema.optional(),
  items: z.array(z.strictObject({ variantId: z.uuid(), quantity: z.number().int().positive().safe() })).min(1),
  payments: z.array(submissionPayment).optional(),
  delivery: ratedDeliveryAssignmentSchema.optional(),
  deliverImmediately: z.boolean().optional(),
  shipImmediately: z.boolean().optional(),
  scheduledDispatchDate: dispatchDateSchema.optional(),
});
export type OrderSubmission = z.infer<typeof submissionSchema>;

export type OrderDraft = DraftOptions & (
  | Readonly<{ kind: "empty"; id?: string; items: readonly [] }>
  | Readonly<{ kind: "items"; id: string;
      items: readonly [OrderDraftItem, ...OrderDraftItem[]] }>);

export type CartError = Readonly<{ code: "INVALID_CART"; message: string }>;
const invalid = () => err<CartError>({ code: "INVALID_CART", message: "Invalid order selection" });

export const emptyOrderDraft = (): OrderDraft => ({ kind: "empty", items: [] });

/** Each payment, taken in order, that is more than the earlier ones leave to collect, with what was left (compared in cents). Core decides; this only keeps a sale core would refuse from being saved. */
export function paymentsOverLeft(payments: readonly DraftPayment[], total: Money): readonly Readonly<{ paymentId: string; left: Money }>[] {
  const over: { paymentId: string; left: Money }[] = [];
  let left: Money = total;
  for (const payment of payments) {
    const checked = checkPaymentAmount(normalizeDecimalInput(payment.amount.trim()), left);
    if (!checked.success) {
      if (checked.error.problem === "exceeds_balance") over.push({ paymentId: payment.paymentId, left });
      continue;
    }
    const next = subtract(checked.data)(left);
    if (next.success) left = next.data;
  }
  return over;
}

/** What the valid payments of a draft add up to, even above the items total (shipping may not be chosen yet). */
export function draftPaidAmount(draft: OrderDraft): Money | null {
  const prepared = prepareUnchecked({ ...draft, ratedDelivery: undefined });
  if (!prepared.success) return null;
  let paid: Money = { amount: 0, currency: prepared.data.shownTotal.currency };
  for (const payment of prepared.data.request.payments ?? []) {
    const sum = add(payment.amount)(paid);
    if (!sum.success) return null;
    paid = sum.data;
  }
  return paid;
}

/** The submission of a draft, refusing one whose payments exceed what the sale leaves to collect. */
export function prepareOrder(draft: OrderDraft): Result<{ request: OrderSubmission; shownTotal: Money }, CartError> {
  const prepared = prepareUnchecked(draft);
  return prepared.success && draft.payments && paymentsOverLeft(draft.payments, prepared.data.shownTotal).length > 0 ? invalid() : prepared;
}

function prepareUnchecked(draft: OrderDraft): Result<{ request: OrderSubmission; shownTotal: Money }, CartError> {
  if (draft.kind === "empty" || new Set(draft.items.map((item) => item.variantId)).size !== draft.items.length) return invalid();
  let total: Money | null = null;
  for (const item of draft.items) {
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || !Number.isSafeInteger(item.shownStock) ||
      item.shownStock < 0 || item.shownUnitPrice.amount <= 0) return invalid();
    const subtotal = multiply(item.shownUnitPrice)(item.quantity);
    if (!subtotal.success) return invalid();
    if (total) {
      const sum = add(subtotal.data)(total);
      if (!sum.success) return invalid();
      total = sum.data;
    } else total = subtotal.data;
  }
  if ("delivery" in draft && draft.delivery !== undefined) return invalid();
  const ratedDelivery = draft.ratedDelivery ? ratedDeliveryAssignmentSchema.safeParse(draft.ratedDelivery) : null;
  if (ratedDelivery && !ratedDelivery.success) return invalid();
  if (ratedDelivery?.success && total) {
    const sum = ratedDelivery.data.expectedPrice === null ? null : add(ratedDelivery.data.expectedPrice)(total);
    if (sum && !sum.success) return invalid();
    if (sum) total = sum.data;
  }
  if (new Set(draft.payments?.map(payment => payment.paymentId)).size !== (draft.payments?.length ?? 0)) return invalid();
  const parsed = submissionSchema.safeParse({ id: draft.id,
    ...(draft.customer ? { customer: customerInputOf(draft.customer) } : {}),
    ...(draft.payments ? { payments: draft.payments.map(({ methodName: _name, ...payment }) => ({ ...payment, amount: { amount: Number(normalizeDecimalInput(payment.amount)), currency: total?.currency } })) } : {}),
    ...(ratedDelivery?.success ? { delivery: ratedDelivery.data } : {}),
    ...(draft.deliverImmediately !== undefined ? { deliverImmediately: draft.deliverImmediately } : {}),
    ...(draft.shipImmediately !== undefined ? { shipImmediately: draft.shipImmediately } : {}),
    ...(draft.scheduledDispatchDate ? { scheduledDispatchDate: draft.scheduledDispatchDate } : {}),
    items: draft.items.map(({ variantId, quantity }) => ({ variantId, quantity })) });
  return parsed.success && total ? ok({ request: parsed.data, shownTotal: total }) : invalid();
}

export function addDraftItem(draft: OrderDraft, item: OrderDraftItem, newId: () => string): Result<OrderDraft, CartError> {
  if (draft.items.some((current) => current.variantId === item.variantId)) return invalid();
  const next: OrderDraft = draft.kind === "empty"
    ? { ...draft, kind: "items", id: draft.id ?? newId(), items: [item] }
    : { ...draft, items: [...draft.items, item] };
  return prepareOrder({ ...next, payments: undefined, ratedDelivery: undefined, deliverImmediately: undefined, shipImmediately: undefined }).success ? ok(next) : invalid();
}

export function changeDraftQuantity(draft: OrderDraft, variantId: string, quantity: number): Result<OrderDraft, CartError> {
  if (draft.kind === "empty" || !draft.items.some((item) => item.variantId === variantId)) return invalid();
  const items = draft.items.map((item) => item.variantId !== variantId ? item
    : { ...item, quantity, ...(item.pricing && Number.isSafeInteger(quantity) && quantity >= 1 ? { shownUnitPrice: resolveLineUnitPrice({ kind: "new", pricing: item.pricing }, quantity) } : {}) });
  const [first, ...rest] = items;
  const next: OrderDraft = { ...draft, items: [first, ...rest] };
  return prepareOrder({ ...next, payments: undefined, ratedDelivery: undefined, deliverImmediately: undefined, shipImmediately: undefined }).success ? ok(next) : invalid();
}

export function removeDraftItem(draft: OrderDraft, variantId: string): OrderDraft {
  if (draft.kind === "empty") return draft;
  const items = draft.items.filter((item) => item.variantId !== variantId);
  const [first, ...rest] = items;
  return first ? { ...draft, items: [first, ...rest] } : { ...draft, kind: "empty", items: [] };
}

const cents = (value: number) => Math.round(value * 100);

/** Whether these payments would deduct stock once the order is created: they cover the total, or one opts into partial deduction. */
export function paymentsDeductStock(payments: readonly DraftPayment[], total: Money | null): boolean {
  if (!total) return false;
  let paid = 0;
  let optsIn = false;
  for (const payment of payments) {
    const amount = Number(normalizeDecimalInput(payment.amount));
    if (!Number.isFinite(amount) || amount <= 0) continue;
    paid += cents(amount);
    optsIn ||= payment.deductStockIfPartial;
  }
  return optsIn || (paid > 0 && paid >= cents(total.amount));
}

export const exceedsShownStock = (items: readonly OrderDraftItem[]) => items.some(item => item.quantity > item.shownStock);

