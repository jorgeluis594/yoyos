import type { BranchId } from "@core/src/features/branches/domain/branch";
import type { Permission } from "@core/src/features/users/domain/role-permissions";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import { z } from "zod";
import { currencies, type Money } from "@shared/money";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { buildPendingOrder, orderStateMachine, type OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { CompanyId, DiscountAuthority, DiscountRequest, OrderCustomer, OrderDiscountError, OrderItem, OrderId, OrderItemId, PositiveInteger, RegisterShiftId, UserId } from "@core/src/features/orders/domain/order";
import { checkDiscountCap, checkProductsCharged, discountLine, hasManualDiscounts, withRequestedOrderDiscount, type DiscountAuthor } from "@core/src/features/orders/domain/order-discounts";
import { internationalPhonePattern } from "@shared/phone";
import { parseDispatchDate, type DispatchDate } from "@shared/dispatch-date";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { Promotion } from "@shared/discounts";
import type { ActiveDiscountsError } from "@core/src/features/discounts/reads-composition";
import { resolveLineUnitPrice } from "@shared/volume-prices";
import type { SaleItem } from "@core/src/features/orders/application/order-snapshots";
import type { OrderCustomerInput } from "@core/src/features/orders/domain/order-customer";
import type { Customer, CustomerDelivery, CustomerId, CustomerName, PhoneNumber } from "@core/src/features/customers/domain/customer";
import type { CustomerReadError, SettleInput, SettleTypedResult } from "@core/src/features/customers/application/settle-customer";
import type { ResolutionOutcome } from "@core/src/features/customers/domain/resolution";
import type { OrderBilling } from "@shared/orders-billing";
import { chatOrderBuyerCopy } from "@core/src/features/orders/domain/chat-order";
import type { ChatId, OrderChatSource } from "@core/src/features/orders/domain/message-order";
import type { ContactId } from "@core/src/features/orders/domain/order";

/** Where the sale was typed: the web «Nueva venta» (`seller_sale`) or the installed app's API (`installed_app`). It only labels the customer log. */
export type CreateOrderSource = "seller_sale" | "installed_app";
/** `automatic_discounts` applies the active promotions; `regular` sells at the regular price (the in-store sale). */
export type OrderPricing = "automatic_discounts" | "regular";
/** The discounts a person gives in a sale, on lines by their variant and on the order, with who gives them and whether the sellers' cap bounds them. */
export type CreateOrderDiscounts = Readonly<{ lines: readonly Readonly<{ variantId: VariantId; discount: DiscountRequest }>[]; order: DiscountRequest;
  authorName: string; authority: DiscountAuthority }>;
/** Where the sale comes from decides its branch in different ways, so a missing branch is never read as «main». */
export type SalePlace =
  | Readonly<{ kind: "main" }>
  /** «Nueva venta», web and mobile; the person's permissions and features were loaded by the request. */
  | Readonly<{ kind: "person"; branchId: BranchId | null; permissions: readonly Permission[]; features: readonly string[] }>
  /** The in-store sale, from the locked shift. */
  | Readonly<{ kind: "register"; branchId: BranchId }>;
/** The chat a sale is saved from and the customer of its contact, read and locked by the caller. */
export type SaleChat = Readonly<{ chatId: ChatId; contactId: ContactId; customer: Readonly<{ id: CustomerId; name: string | null; phone: string | null;
  /** No phone and no document: the typed buyer takes its place. */ empty: boolean }> }>;
export type CreateOrderInput = Readonly<{ id: OrderId;
  /** Set only by a sale saved from a chat: the order is of that chat. */
  ofChat?: SaleChat; place: SalePlace; pricing: OrderPricing; discounts?: CreateOrderDiscounts; scheduledDispatchDate?: DispatchDate; customer?: OrderCustomerInput; source?: CreateOrderSource;
  /** The home delivery the sale is created with, recorded as its customer's last delivery. The delivery itself is saved by the next step. */
  homeDelivery?: CustomerDelivery;
  /** Set only by the in-store sale: the order joins the shift, `sellerId` sold it and whoever creates it charged it. */
  inStore?: InStoreSaleInput;
  items: readonly [Readonly<{ variantId: VariantId; quantity: PositiveInteger }>, ...Readonly<{ variantId: VariantId; quantity: PositiveInteger }> []] }>;
export type InStoreSaleInput = Readonly<{ shiftId: RegisterShiftId; sellerId: UserId; expectedTotal: Money }>;
export type OrderAccess = Readonly<{ companyId: CompanyId; userId: UserId }>;
/** An access that changes a saved order: who a discount is from and whether the sellers' cap bounds it. */
export type SellingAccess = OrderAccess & Readonly<{ userName: string; discountAuthority: DiscountAuthority }>;
export type CreateOrderError = OrderDiscountError | Readonly<{ code: "INVALID_ORDER" | "CURRENCY_MISMATCH" | "ORDER_ALREADY_EXISTS" | "VARIANT_NOT_FOUND" | "CUSTOMER_NOT_FOUND" | "BRANCH_NOT_ALLOWED" | "BRANCH_REQUIRED" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA";
  message: string; variantId?: string; item?: number }>;
type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
/** What the orders composition logs about the customer of a new order (section 13 of the design); the use case decides when. */
export type CreateCustomerEvent =
  | Readonly<{ kind: "resolved"; orderNumber: OrderNumber; customerId: CustomerId; outcome: ResolutionOutcome; source: CreateOrderSource }>
  | Readonly<{ kind: "write_failed"; orderNumber: OrderNumber; operation: "settle_typed_customer" | "find_customer" | "remember_order_details"; errorCode: string }>;
export type CreateOrderDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, CreateOrderError>>) => Promise<Result<T, CreateOrderError>>;
  orderExists: (id: OrderId, companyId: CompanyId) => Promise<Result<boolean, PersistenceError>>;
  /** Branches capability: the branch the sale belongs to, decided inside the transaction before any write. */
  resolveSaleBranch: (place: SalePlace, access: OrderAccess) => Promise<Result<BranchId, CreateOrderError>>;
  /** One lookup for the whole order. Variants that are not sellable are absent from the result. */
  findVariants: (ids: readonly VariantId[], companyId: CompanyId) => Promise<Result<readonly (SaleItem & Readonly<{ productId: string }>)[], PersistenceError>>;
  /** Discounts capability: the promotions active today for these products, in one read. */
  activePromotions: (productIds: readonly ProductId[]) => Promise<Result<ReadonlyMap<ProductId, readonly Promotion[]>, ActiveDiscountsError>>;
  /** Discounts capability: the sellers' cap, read only for a capped person that gives a discount. */
  sellerDiscountCap: () => Promise<Result<number | null, ActiveDiscountsError>>;
  reportDiscountRefused: (event: Readonly<{ companyId: CompanyId; userId: UserId; orderId: OrderId; error: OrderDiscountError }>) => void;
  allocateNumber: (companyId: CompanyId) => Promise<Result<OrderNumber, PersistenceError>>;
  /** With `source` the order is saved as one of that chat. */
  saveOrder: (order: OrderAggregate, source?: OrderChatSource) => Promise<Result<null, PersistenceError | Readonly<{ code: "ORDER_ALREADY_EXISTS"; message: string }> | Readonly<{ code: "VARIANT_NOT_FOUND"; message: string; variantId: string }>>>;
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
const discount = z.strictObject({ value: z.union([z.strictObject({ kind: z.literal("percent"), percent: z.number() }),
  z.strictObject({ kind: z.literal("amount"), amount: z.strictObject({ amount: z.number(), currency: z.enum(currencies) }) })]), reason: z.string().nullable() }).nullable();
const discountsInput = z.strictObject({ lines: z.array(z.strictObject({ variantId: z.uuid(), discount })), order: discount,
  authorName: z.string(), authority: z.enum(["unlimited", "capped"]) });
const place = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("main") }),
  z.strictObject({ kind: z.literal("person"), branchId: z.uuid().nullable(), permissions: z.array(z.string()), features: z.array(z.string()) }),
  z.strictObject({ kind: z.literal("register"), branchId: z.uuid() }),
]);
const saleChat = z.strictObject({ chatId: z.uuid(), contactId: z.uuid(),
  customer: z.strictObject({ id: z.uuid(), name: z.string().nullable(), phone: z.string().nullable(), empty: z.boolean() }) });
const selection = z.strictObject({ id: z.uuid(), ofChat: saleChat.optional(), place, pricing: z.enum(["automatic_discounts", "regular"]), customer: customerInput.optional(), source: z.enum(["seller_sale", "installed_app"]).optional(),
  homeDelivery: z.strictObject({ districtCode: z.string().min(1), address: z.string().min(1) }).optional(), discounts: discountsInput.optional(),
  inStore: z.strictObject({ shiftId: z.uuid(), sellerId: z.string().min(1), expectedTotal: z.strictObject({ amount: z.number().nonnegative(), currency: z.enum(currencies) }) }).optional(), scheduledDispatchDate: z.string().refine((value) => parseDispatchDate(value).success).optional(), items: z.array(z.strictObject({
  variantId: z.uuid(), quantity: z.number().int().positive().safe(),
})).min(1) });
/** An entry point may pass an access that also sells (`SellingAccess`). */
const access = z.object({ companyId: z.uuid(), userId: z.string().min(1) });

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
  const branch = await deps.resolveSaleBranch(input.place, context);
  if (!branch.success) return branch;
  const found = await deps.findVariants(input.items.map((item) => item.variantId), context.companyId);
  if (!found.success) return found;
  const byId = new Map(found.data.map((variant) => [variant.variantId, variant]));
  // Read before the number: allocating it locks the company's row until the commit.
  const promotions = input.pricing === "regular" ? ok(new Map<ProductId, readonly Promotion[]>())
    : await deps.activePromotions([...new Set(found.data.map((variant) => variant.productId as ProductId))]);
  if (!promotions.success) return promotions;
  const author = { userId: context.userId, name: input.discounts?.authorName ?? "" };
  const requested = new Map(input.discounts?.lines.map((line) => [line.variantId, line.discount]));
  const refused = (error: OrderDiscountError) => {
    deps.reportDiscountRefused({ companyId: context.companyId, userId: context.userId, orderId: input.id, error });
    return err(error);
  };
  const items: OrderItem[] = [];
  for (const item of input.items) {
    const variant = byId.get(item.variantId);
    if (!variant) return err({ code: "VARIANT_NOT_FOUND", message: "Variant is not available", variantId: item.variantId });
    const { variantId, productName, variantAttributes, sku } = variant;
    const regular = resolveLineUnitPrice({ kind: "new", pricing: { salePrice: variant.unitPrice, volumePrices: variant.volumePrices } }, item.quantity);
    const line = discountLine({ id: deps.newItemId(), variantId, productName, variantAttributes, sku, quantity: item.quantity, unitPrice: regular, subtotal: regular,
      mentionedPrice: null, stockDeductedQuantity: 0 }, { regular, promotions: promotions.data.get(variant.productId as ProductId) ?? [], request: requested.get(variantId), author });
    if (!line.success) return refused(line.error);
    items.push(line.data);
  }
  const discounted = discountedOrder(input, context, branch.data, items, author, deps);
  if (!discounted.success) return discounted.error.code === "INVALID_DISCOUNT" || discounted.error.code === "DISCOUNTS_COVER_PRODUCTS" ? refused(discounted.error) : discounted;
  // The cap is read before the number: allocating it locks the company's row until the commit.
  const authority = input.discounts?.authority;
  if (authority === "capped" && hasManualDiscounts(discounted.data)) {
    const cap = await deps.sellerDiscountCap();
    if (!cap.success) return cap;
    const within = checkDiscountCap({ before: null, after: discounted.data, authority, percent: cap.data });
    if (!within.success) return refused(within.error);
  }
  const number = await deps.allocateNumber(context.companyId);
  if (!number.success) return number;
  const linked = await linkCustomer(input, number.data, deps);
  if (!linked.success) return linked;
  const numbered = { ...discounted.data, number: number.data };
  const placed = input.inStore ? { ...numbered, inStore: { shiftId: input.inStore.shiftId, cashierId: context.userId } } : numbered;
  const ofCustomer = linked.data ? { ...placed, customerId: linked.data.customerId, billing: linked.data.billing } : placed;
  const order = input.ofChat ? { ...ofCustomer, chatId: input.ofChat.chatId } : ofCustomer;
  const saved = input.ofChat && linked.data ? await deps.saveOrder(order, { chatId: input.ofChat.chatId, customerId: linked.data.customerId }) : await deps.saveOrder(order);
  if (!saved.success) return saved;
  const remembered = await rememberDetails(order, input.homeDelivery, deps);
  return remembered.success ? ok(order) : remembered;
}

/** A number that only stands until the sale takes its own, so the order is built and checked before it. */
const unnumbered = 1001 as OrderNumber;

/** The new order with its line discounts and the order discount asked, still without its number. */
function discountedOrder(input: CreateOrderInput, context: OrderAccess, branchId: BranchId, items: readonly OrderItem[], author: DiscountAuthor,
  deps: Pick<CreateOrderDependencies, "newItemId" | "clock">): Result<OrderAggregate, CreateOrderError> {
  if (items.every((item) => item.unitPrice.amount === 0))
    return err({ code: "DISCOUNTS_COVER_PRODUCTS", message: "The discounts cover all the products" });
  const built = buildPendingOrder({ number: unnumbered, id: input.id, companyId: context.companyId, branchId, sellerId: input.inStore?.sellerId ?? context.userId,
    customer: orderCustomerOf(input),
    createdAt: deps.clock(), items, scheduledDispatchDate: input.scheduledDispatchDate });
  if (!built.success) return built;
  const asked = withRequestedOrderDiscount(built.data, input.discounts?.order ?? undefined, author);
  if (!asked.success) return asked;
  if (!asked.data.discounts) return ok(asked.data);
  const spread = orderStateMachine.appendItems(asked.data, [], deps.newItemId);
  if (!spread.success) return spread;
  const charged = checkProductsCharged(spread.data);
  return charged.success ? ok(spread.data) : charged;
}

/** An order of a chat keeps its buyer's contact, with who the seller typed or else what the contact's customer has. */
function orderCustomerOf({ customer, ofChat: chat }: CreateOrderInput): OrderCustomer {
  const typed = customer ? { name: customer.name.trim(), phone: customer.phone } : null;
  if (!chat) return typed ? { kind: "buyer", ...typed } : { kind: "general_public" };
  const copy = chatOrderBuyerCopy(chat.customer);
  const buyer = typed ?? (copy.kind === "copy" ? copy : null);
  return { kind: "contact", contactId: chat.contactId, name: buyer?.name ?? null, phone: buyer?.phone ?? null };
}

type LinkedCustomer = Readonly<{ customerId: CustomerId; billing: OrderBilling | null }>;

/** A picked customer is verified and lends its last billing, and its identity is not written. A typed one is resolved (the match keeps its name), which takes the identity lock after the creation's counter row lock. */
async function linkCustomer(input: CreateOrderInput, number: OrderNumber, deps: Omit<CreateOrderDependencies, "transaction">): Promise<Result<LinkedCustomer | null, CreateOrderError>> {
  const customer = input.customer;
  // A sale of a chat without a chosen customer is of the contact's one.
  if (!customer) return ok(input.ofChat ? { customerId: input.ofChat.customer.id, billing: null } : null);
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
  const settled = await deps.settleTypedCustomer({ current: input.ofChat?.customer.empty ? input.ofChat.customer.id : null, document: customer.document, phone: customer.phone as PhoneNumber, name: customer.name.trim() as CustomerName });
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
