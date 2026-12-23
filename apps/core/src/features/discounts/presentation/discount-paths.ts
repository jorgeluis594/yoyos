import type { DiscountKind } from "@core/src/features/discounts/domain/discount";

/** The page of one discount under the list; `id` "new" is the empty form. */
export const discountPath = (kind: DiscountKind, listPath: string, id: string) =>
  `${listPath}/${kind === "promotion" ? "promotions" : "free-deliveries"}/${id}`;
