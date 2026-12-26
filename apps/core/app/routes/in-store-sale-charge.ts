import type { ActionFunctionArgs } from "react-router";
import type { CompanyId, UserId } from "@shared/identity";
import { privateUserContext } from "@core/app/private-user-context";
import { inStoreSales } from "@core/src/features/in-store-sales/composition";
import type { ChargeInStoreSaleError, ChargeInStoreSaleInput, InStorePayment } from "@core/src/features/in-store-sales/application/charge-in-store-sale";
import { chargeErrorSchema, chargeRequestSchema, saleResponseSchema, type ChargeRequest } from "@core/src/features/in-store-sales/presentation/schemas";
import type { OrderId, PaymentId, PositiveInteger, RegisterShiftId } from "@core/src/features/orders/domain/order";
import type { PaymentMethodId } from "@core/src/features/orders/domain/payment";
import { toOrderCustomerInput } from "@core/src/features/orders/presentation/order-customer-input";
import type { VariantId } from "@core/src/features/products/domain/product";
import { reportPlaceRefused } from "@core/src/features/branches/presentation/place-refused";
import { resourceRefusal } from "@core/app/page-access";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";

export { middleware } from "@core/app/private-access";

const noStore = { "Cache-Control": "no-store" };

const statuses = {
  INVALID_SALE: 400, PAYMENTS_DO_NOT_MATCH: 400, ORDER_ALREADY_EXISTS: 409, TOTAL_CHANGED: 409, REGISTER_CLOSED: 409,
  INSUFFICIENT_STOCK: 422, VARIANT_NOT_FOUND: 422, PAYMENT_METHOD_NOT_FOUND: 422, SELLER_NOT_ACTIVE: 422,
  BRANCH_NOT_ALLOWED: 409, SELLER_NOT_IN_BRANCH: 422,
  INVALID_BUYER: 422, PROFILE_INCOMPLETE: 422, TOKEN_REFUSED: 422, INVOICING_UNAVAILABLE: 422,
  PERSISTENCE_UNAVAILABLE: 503, INVALID_STORED_DATA: 500,
} as const;

function refusal(error: ChargeInStoreSaleError | Readonly<{ code: "INVALID_SALE" }>): Response {
  return Response.json(chargeErrorSchema.parse({ error }), { status: statuses[error.code], headers: noStore });
}

function toInput(request: ChargeRequest): ChargeInStoreSaleInput {
  const item = ({ variantId, quantity }: ChargeRequest["items"][number]) => ({ variantId: variantId as VariantId, quantity: quantity as PositiveInteger });
  const payment = ({ paymentId, paymentMethodId, amount }: ChargeRequest["payments"][number]): InStorePayment =>
    ({ paymentId: paymentId as PaymentId, paymentMethodId: paymentMethodId as PaymentMethodId, amount });
  const [firstItem, ...items] = request.items;
  const [firstPayment, ...payments] = request.payments;
  return { orderId: request.orderId as OrderId, shiftId: request.shiftId as RegisterShiftId, sellerId: request.sellerId as UserId,
    ...(request.customer ? { customer: toOrderCustomerInput(request.customer) } : {}), items: [item(firstItem!), ...items.map(item)],
    expectedTotal: request.expectedTotal, payments: [payment(firstPayment!), ...payments.map(payment)], voucher: request.voucher };
}

export async function action({ context, request }: ActionFunctionArgs) {
  const forbidden = resourceRefusal(context, "orders.sell", inStoreSalesFeature);
  if (forbidden) return forbidden;
  const input = chargeRequestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return refusal({ code: "INVALID_SALE" });
  const { company, user, permissions, features } = context.get(privateUserContext);
  const charged = await inStoreSales.charge(toInput(input.data), { companyId: company.id as CompanyId, userId: user.id as UserId, country: company.country, permissions, features });
  if (!charged.success) {
    if (charged.error.code === "BRANCH_NOT_ALLOWED")
      reportPlaceRefused({ companyId: company.id, userId: user.id, operation: "charge_in_store_sale", code: charged.error.code, readsBranches: true });
    return refusal(charged.error);
  }
  return Response.json(saleResponseSchema.parse({ sale: charged.data }), { status: 201, headers: noStore });
}
