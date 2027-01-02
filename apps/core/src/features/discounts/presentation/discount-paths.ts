import type { DiscountKind } from "@core/src/features/discounts/domain/discount";

/** The page of one discount under the list; `id` "new" is the empty form. */
export const discountPath = (kind: DiscountKind, listPath: string, id: string) =>
  `${listPath}/${kind === "promotion" ? "promotions" : "free-deliveries"}/${id}`;

/** The empty form filled from another discount of the same kind. */
export const duplicatePath = (kind: DiscountKind, listPath: string, id: string) =>
  `${discountPath(kind, listPath, "new")}?from=${encodeURIComponent(id)}`;
