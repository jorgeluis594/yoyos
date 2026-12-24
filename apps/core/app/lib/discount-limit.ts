import { orders } from "@core/src/features/orders/composition";
import { sellingAccessOf } from "@core/src/features/orders/application/selling-access";
import type { DiscountLimit } from "@core/src/features/orders/application/read-discount-limit";

/** What the person may give, for a page. An unread cap leaves the screen without one: core still checks it on save. */
export async function discountLimitOf(access: Parameters<typeof sellingAccessOf>[0]): Promise<DiscountLimit | undefined> {
  const limit = await orders.readDiscountLimit(sellingAccessOf(access));
  return limit.success ? limit.data : undefined;
}
