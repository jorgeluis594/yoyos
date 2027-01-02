import { err, ok } from "@shared/functional";
import { compare, type Currency, type Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { DeliverySettings, ResolveSelectedRateInput, ResolvedDeliveryRate, ResolveRateError } from "@core/src/features/delivery-settings";
import type { CompanyId } from "@shared/identity";
import type { DistrictError } from "@shared/locations";
import { buildRatedDeliverySnapshot, parseRatedDeliverySelection, parseDeliverySnapshot, validateDeliveryCost,
  type DeliveryAuthor, type ResolvedDelivery } from "@core/src/features/orders/domain/order-state-machine";
import type { SetDeliveryError } from "@core/src/features/orders/application/set-delivery";

/** Resolving a rate decides nothing about the free delivery, so it never refuses for losing it. */
export type ResolveShippingError = Exclude<SetDeliveryError, { code: "FREE_DELIVERY_LOST" }> | ResolveRateError | DistrictError;
export type ResolveShippingDependencies = Readonly<{
  getStoreSettings: (companyId: CompanyId) => Promise<Result<DeliverySettings, ResolveShippingError>>;
  resolveSelectedDeliveryRate: (input: ResolveSelectedRateInput) => Promise<Result<ResolvedDeliveryRate, ResolveShippingError>>;
}>;

// The assigning use case owns the transaction and keeps configuration locks until its writes finish.
export async function resolveShippingCost(input: unknown, context: Readonly<{ companyId: CompanyId; author: DeliveryAuthor; asQuoted?: boolean }>,
  currency: Currency, expectedPrice: Money | null, deps: ResolveShippingDependencies): Promise<Result<ResolvedDelivery, ResolveShippingError>> {
  const parsed = parseRatedDeliverySelection(input);
  if (!parsed.success) return parsed;
  const expected = expectedPrice === null ? ok(null) : validateDeliveryCost(expectedPrice, currency);
  if (!expected.success) return expected;
  const selection = parsed.data;
  let resolved: ResolvedDelivery;
  if (selection.method === "store") {
    const found = await deps.getStoreSettings(context.companyId);
    if (!found.success) return found;
    if (!found.data.store.enabled || !found.data.store.pickupPoint)
      return err({ code: "DELIVERY_METHOD_DISABLED", message: "Store pickup is disabled" });
    const snapshot = parseDeliverySnapshot({ ...selection, pickupPoint: found.data.store.pickupPoint,
      settingsVersion: found.data.version, recordedBy: context.author });
    if (!snapshot.success) return snapshot;
    resolved = { delivery: snapshot.data, cost: { amount: 0, currency }, zoneId: null, dispatch: null };
  } else {
    const asQuoted = context.asQuoted ? { asQuoted: true } : {};
    const rate = await deps.resolveSelectedDeliveryRate(selection.method === "home"
      ? { companyId: context.companyId, rateId: selection.rateId, method: "home", districtCode: selection.destination.districtCode, ...asQuoted }
      : { companyId: context.companyId, rateId: selection.rateId, method: "agency", districtCode: selection.districtCode, agencyId: selection.agencyId, ...asQuoted });
    if (!rate.success) return rate;
    if (rate.data.price !== null && rate.data.price.currency !== currency) return err({ code: "RATE_UNAVAILABLE", message: "Selected delivery rate is unavailable" });
    const price = rate.data.price === null ? ok(null) : validateDeliveryCost(rate.data.price, currency);
    if (!price.success) return price;
    const snapshot = buildRatedDeliverySnapshot(selection, rate.data, context.author);
    if (!snapshot.success) return snapshot;
    resolved = { delivery: snapshot.data, cost: price.data, zoneId: rate.data.zoneId, dispatch: rate.data.dispatch };
  }
  // A price that appears or disappears is a new quote; only two different prices are a changed total.
  if ((resolved.cost === null) !== (expected.data === null)) return err({ code: "RATE_UNAVAILABLE", message: "Selected delivery rate is unavailable" });
  if (resolved.cost === null || expected.data === null) return ok(resolved);
  const price = compare(resolved.cost)(expected.data);
  if (!price.success) return err({ code: "INVALID_ORDER", message: price.error.message });
  return price.data === 0 ? ok(resolved)
    : err({ code: "TOTAL_CHANGED", message: "Delivery price changed", currentPrice: { ...resolved.cost } });
}
