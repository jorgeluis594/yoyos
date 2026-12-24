import { map, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { SellingAccess } from "@core/src/features/orders/application/create-order";
import type { ActiveDiscountsError } from "@core/src/features/discounts/reads-composition";

export type DiscountLimit = Readonly<{ kind: "unlimited" }> | Readonly<{ kind: "none" }> | Readonly<{ kind: "percent"; percent: number }>;
export type ReadDiscountLimitDependencies = Readonly<{ sellerDiscountCap: () => Promise<Result<number | null, ActiveDiscountsError>> }>;

/** What a person may give, for the screens: no limit, the sellers' percentage, or nothing while no cap is defined. */
export async function readDiscountLimit(access: Pick<SellingAccess, "discountAuthority">, deps: ReadDiscountLimitDependencies): Promise<Result<DiscountLimit, ActiveDiscountsError>> {
  if (access.discountAuthority === "unlimited") return ok<DiscountLimit>({ kind: "unlimited" });
  return map(await deps.sellerDiscountCap(), (percent): DiscountLimit => percent === null ? { kind: "none" } : { kind: "percent", percent });
}
