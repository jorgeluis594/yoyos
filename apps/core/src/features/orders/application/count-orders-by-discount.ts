import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@core/src/features/orders/domain/order";

export type DiscountUsageInput = Readonly<{ promotionIds: readonly string[]; freeDeliveryIds: readonly string[] }>;
/** Orders per discount id; an id without orders has no entry. */
export type DiscountUsage = Readonly<{ promotions: ReadonlyMap<string, number>; freeDeliveries: ReadonlyMap<string, number> }>;
export type DiscountUsageError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

export async function countOrdersByDiscount(input: DiscountUsageInput, access: Readonly<{ companyId: CompanyId }>,
  deps: Readonly<{ readDiscountUsage: (input: DiscountUsageInput, companyId: CompanyId) => Promise<Result<DiscountUsage, DiscountUsageError>> }>,
): Promise<Result<DiscountUsage, DiscountUsageError>> {
  if (input.promotionIds.length === 0 && input.freeDeliveryIds.length === 0) return ok({ promotions: new Map(), freeDeliveries: new Map() });
  return deps.readDiscountUsage(input, access.companyId);
}
