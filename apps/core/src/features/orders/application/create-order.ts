import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { buildPendingOrder, type OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { CompanyId, DiscountRequest, OrderItem, OrderId, OrderItemId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import { internationalPhonePattern } from "@shared/phone";
import { parseDispatchDate, type DispatchDate } from "@shared/dispatch-date";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { priceLine, type Promotion } from "@shared/discounts";
import type { Money } from "@shared/money";
import type { ActiveDiscountsError } from "@core/src/features/discounts/reads-composition";
import { resolveLineUnitPrice } from "@shared/volume-prices";
import type { SaleItem } from "@core/src/features/orders/application/order-snapshots";
import type { OrderCustomerInput } from "@core/src/features/orders/domain/order-customer";
import type { Customer, CustomerDelivery, CustomerId, CustomerName, PhoneNumber } from "@core/src/features/customers/domain/customer";
import type { CustomerReadError, SettleInput, SettleTypedResult } from "@core/src/features/customers/application/settle-customer";
import type { ResolutionOutcome } from "@core/src/features/customers/domain/resolution";
import type { OrderBilling } from "@shared/orders-billing";

/** Where the sale was typed: the web «Nueva venta» (`seller_sale`) or the installed app's API (`installed_app`). It only labels the customer log. */
export type CreateOrderSource = "seller_sale" | "installed_app";
/** `automatic_discounts` applies the active promotions; `regular` sells at the regular price (the in-store sale). */
export type OrderPricing = "automatic_discounts" | "regular";
/** The discounts a person gives in a sale: on lines, by their variant, and on the order. */
export type CreateOrderDiscounts = Readonly<{ lines: readonly Readonly<{ variantId: VariantId; discount: DiscountRequest }>[]; order: DiscountRequest }>;
export type CreateOrderInput = Readonly<{ id: OrderId; pricing: OrderPricing; discounts?: CreateOrderDiscounts; scheduledDispatchDate?: DispatchDate; customer?: OrderCustomerInput; source?: CreateOrderSource;
  /** The home delivery the sale is created with, recorded as its customer's last delivery. The delivery itself is saved by the next step. */
  homeDelivery?: CustomerDelivery;
  items: readonly [Readonly<{ variantId: VariantId; quantity: PositiveInteger }>, ...Readonly<{ variantId: VariantId; quantity: PositiveInteger }> []] }>;
export type OrderAccess = Readonly<{ companyId: CompanyId; userId: UserId }>;
export type CreateOrderError = Readonly<{ code: "INVALID_ORDER" | "CURRENCY_MISMATCH" | "ORDER_ALREADY_EXISTS" | "VARIANT_NOT_FOUND" | "CUSTOMER_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA";
  message: string; variantId?: string; item?: number }>;
type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
/** What the orders composition logs about the customer of a new order (section 13 of the design); the use case decides when. */
export type CreateCustomerEvent =
  | Readonly<{ kind: "resolved"; orderNumber: OrderNumber; customerId: CustomerId; outcome: ResolutionOutcome; source: CreateOrderSource }>
  | Readonly<{ kind: "write_failed"; orderNumber: OrderNumber; operation: "settle_typed_customer" | "find_customer" | "remember_order_details"; errorCode: string }>;
export type CreateOrderDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, CreateOrderError>>) => Promise<Result<T, CreateOrderError>>;
  orderExists: (id: OrderId, companyId: CompanyId) => Promise<Result<boolean, PersistenceError>>;
  /** One lookup for the whole order. Variants that are not sellable are absent from the result. */
  findVariants: (ids: readonly VariantId[], companyId: CompanyId) => Promise<Result<readonly (SaleItem & Readonly<{ productId: string }>)[], PersistenceError>>;
  /** Discounts capability: the promotions active today for these products, in one read. */
  activePromotions: (productIds: readonly ProductId[]) => Promise<Result<ReadonlyMap<ProductId, readonly Promotion[]>, ActiveDiscountsError>>;
  allocateNumber: (companyId: CompanyId) => Promise<Result<OrderNumber, PersistenceError>>;
  saveOrder: (order: OrderAggregate) => Promise<Result<null, PersistenceError | Readonly<{ code: "ORDER_ALREADY_EXISTS"; message: string }> | Readonly<{ code: "VARIANT_NOT_FOUND"; message: string; variantId: string }>>>;
  /** Company-scoped: a customer of another company is absent. */
  findCustomerForOrder: (input: Readonly<{ customerId: CustomerId }>) => Promise<Result<Customer | null, CustomerReadError>>;
  settleTypedCustomer: (input: SettleInput) => Promise<Result<SettleTypedResult, CustomerReadError>>;
  rememberOrderDetails: (input: Readonly<{ customerId: CustomerId; homeDelivery?: CustomerDelivery; billing?: OrderBilling }>) => Promise<Result<null, PersistenceError>>;
  reportCustomer: (event: CreateCustomerEvent) => void;
  newItemId: () => OrderItemId;
  clock: () => Date;
}>;

const buyerFields = { name: z.string().trim().min(1), phone: z.string().regex(internationalPhonePattern) };
const customerInput = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("picked"), customerId: z.uuid(), ...buyerFields }),
  z.strictObject({ kind: z.literal("typed"), ...buyerFields, document: z.strictObject({ type: z.enum(["national_id", "foreign_id", "passport"]), number: z.string().min(1) }).nullable() }),
]);
// `discounts` is refused here until the use case applies them.
const selection = z.strictObject({ id: z.uuid(), pricing: z.enum(["automatic_discounts", "regular"]), customer: customerInput.optional(), source: z.enum(["seller_sale", "installed_app"]).optional(),
  homeDelivery: z.strictObject({ districtCode: z.string().min(1), address: z.string().min(1) }).optional(), scheduledDispatchDate: z.string().refine((value) => parseDispatchDate(value).success).optional(), items: z.array(z.strictObject({
  variantId: z.uuid(), quantity: z.number().int().positive().safe(),
})).min(1) });
const access = z.strictObject({ companyId: z.uuid(), userId: z.string().min(1) });

export async function createOrder(input: CreateOrderInput, context: OrderAccess, deps: CreateOrderDependencies): Promise<Result<OrderAggregate, CreateOrderError>> {
  if (!selection.safeParse(input).success || !access.safeParse(context).success ||
    new Set(input.items.map((item) => item.variantId)).size !== input.items.length) return err({ code: "INVALID_ORDER", message: "Invalid order input" });
  return deps.transaction(context.companyId, () => createOrderInTransaction(input, context, deps));
}

export async function createOrderInTransaction(input: CreateOrderInput, context: OrderAccess, deps: Omit<CreateOrderDependencies, "transaction">): Promise<Result<OrderAggregate, CreateOrderError>> {
  if (!selection.safeParse(input).success || !access.safeParse(context).success ||
    new Set(input.items.map((item) => item.variantId)).size !== input.items.length) return err({ code: "INVALID_ORDER", message: "Invalid order input" });
  const existing = await deps.orderExists(input.id, context.companyId);
  if (!existing.success) return existing;
  if (existing.data) return err({ code: "ORDER_ALREADY_EXISTS", message: "Order already exists" });
  const found = await deps.findVariants(input.items.map((item) => item.variantId), context.companyId);
  if (!found.success) return found;
  const byId = new Map(found.data.map((variant) => [variant.variantId, variant]));
  // Read before the number: allocating it locks the company's row until the commit.
  const promotions = input.pricing === "regular" ? ok(new Map<ProductId, readonly Promotion[]>())
    : await deps.activePromotions([...new Set(found.data.map((variant) => variant.productId as ProductId))]);
  if (!promotions.success) return promotions;
  const items = [];
  for (const item of input.items) {
    const variant = byId.get(item.variantId);
    if (!variant) return err({ code: "VARIANT_NOT_FOUND", message: "Variant is not available", variantId: item.variantId });
    const { variantId, productName, variantAttributes, sku } = variant;
    const regular = resolveLineUnitPrice({ kind: "new", pricing: { salePrice: variant.unitPrice, volumePrices: variant.volumePrices } }, item.quantity);
    const { unitPrice, discounts } = promotedPrice(regular, promotions.data.get(variant.productId as ProductId) ?? []);
    items.push({ variantId, productName, variantAttributes, sku, unitPrice, id: deps.newItemId(), quantity: item.quantity, ...discounts ? { discounts } : {} });
  }
  const number = await deps.allocateNumber(context.companyId);
  if (!number.success) return number;
  const linked = await linkCustomer(input, number.data, deps);
  if (!linked.success) return linked;
  const built = buildPendingOrder({ number: number.data, id: input.id, companyId: context.companyId, sellerId: context.userId,
    customer: input.customer ? { kind: "buyer", name: input.customer.name.trim(), phone: input.customer.phone } : { kind: "general_public" },
    createdAt: deps.clock(), items, scheduledDispatchDate: input.scheduledDispatchDate });
  if (!built.success) return built;
  const order = linked.data ? { ...built.data, customerId: linked.data.customerId, billing: linked.data.billing } : built.data;
  const saved = await deps.saveOrder(order);
  if (!saved.success) return saved;
  const remembered = await rememberDetails(order, input.homeDelivery, deps);
  return remembered.success ? ok(order) : remembered;
}

/** The price of a new line, and what it keeps of the promotion that gave it. */
function promotedPrice(regular: Money, promotions: readonly Promotion[]): Readonly<{ unitPrice: Money; discounts?: OrderItem["discounts"] }> {
  const { unitPrice, promotion } = priceLine({ regularUnitPrice: regular, promotions, manual: null });
  return promotion ? { unitPrice, discounts: { regularUnitPrice: regular, promotion, manual: null, orderShare: { amount: 0, currency: regular.currency } } } : { unitPrice };
}

type LinkedCustomer = Readonly<{ customerId: CustomerId; billing: OrderBilling | null }>;

/** A picked customer is verified and lends its last billing, and its identity is not written. A typed one is resolved (the match keeps its name), which takes the identity lock after the creation's counter row lock. */
async function linkCustomer(input: CreateOrderInput, number: OrderNumber, deps: Omit<CreateOrderDependencies, "transaction">): Promise<Result<LinkedCustomer | null, CreateOrderError>> {
  const customer = input.customer;
  if (!customer) return ok(null);
  const failed = <E extends CustomerReadError>(operation: "settle_typed_customer" | "find_customer", error: E) => {
    deps.reportCustomer({ kind: "write_failed", orderNumber: number, operation, errorCode: error.code });
    return err(error);
  };
  if (customer.kind === "picked") {
    const found = await deps.findCustomerForOrder({ customerId: customer.customerId });
    if (!found.success) return failed("find_customer", found.error);
    if (!found.data) return err({ code: "CUSTOMER_NOT_FOUND", message: "Customer is not available" });
    return ok({ customerId: found.data.id, billing: found.data.lastBilling });
  }
  const settled = await deps.settleTypedCustomer({ current: null, document: customer.document, phone: customer.phone as PhoneNumber, name: customer.name.trim() as CustomerName });
  if (!settled.success) return failed("settle_typed_customer", settled.error);
  deps.reportCustomer({ kind: "resolved", orderNumber: number, customerId: settled.data.customer.id, outcome: settled.data.outcome, source: input.source ?? "seller_sale" });
  return ok({ customerId: settled.data.customer.id, billing: null });
}

/** The order got its customer: its home delivery and billing become the customer's last ones. */
async function rememberDetails(order: OrderAggregate, homeDelivery: CustomerDelivery | undefined, deps: Omit<CreateOrderDependencies, "transaction">): Promise<Result<null, CreateOrderError>> {
  if (!order.customerId || (!homeDelivery && !order.billing)) return ok(null);
  const remembered = await deps.rememberOrderDetails({ customerId: order.customerId,
    ...(homeDelivery ? { homeDelivery } : {}), ...(order.billing ? { billing: order.billing } : {}) });
  if (!remembered.success) deps.reportCustomer({ kind: "write_failed", orderNumber: order.number, operation: "remember_order_details", errorCode: remembered.error.code });
  return remembered;
}
