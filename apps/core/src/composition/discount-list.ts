import { discounts } from "@core/src/features/discounts/composition";
import type { DiscountListCriteria } from "@core/src/features/discounts/application/list-discounts";
import { orders } from "@core/src/features/orders/composition";
import type { CompanyId } from "@core/src/features/orders/domain/order";

/** «Descuentos»: the discounts with the orders that used each one, which `orders` counts. Runs inside the company's tenant context. */
export const listDiscountsWithOrders = (criteria: DiscountListCriteria, access: Readonly<{ companyId: CompanyId }>) =>
  discounts.list(criteria, async (ids) => {
    const counted = await orders.countOrdersByDiscount(ids, access);
    return counted.success ? counted : { success: false, error: { code: counted.error.code, message: counted.error.message } };
  });
