/** What the web page routes and the app's `/api` routes of the in-store sale share: inputs, bodies and statuses. Each keeps its envelope. */
import { z } from "zod";
import type { UserId } from "@shared/identity";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { catalogResponseSchema, codeResponseSchema, stockResponseSchema, type ChargeRequest } from "@shared/contracts/in-store-sales";
import type { SaleVariant } from "@shared/in-store-sale";
import type { ChargeInStoreSaleInput, InStorePayment } from "@core/src/features/in-store-sales/application/charge-in-store-sale";
import type { VoucherIssueError } from "@core/src/features/in-store-sales/application/issue-in-store-voucher";
import type { OrderId, PaymentId, PositiveInteger, RegisterShiftId } from "@core/src/features/orders/domain/order";
import type { PaymentMethodId } from "@core/src/features/orders/domain/payment";
import { toOrderCustomerInput } from "@core/src/features/orders/http-composition";
import { findSellableVariantStock } from "@core/src/features/products";
import { products } from "@core/src/features/products/composition";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ImageId, ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { StockScope } from "@core/src/features/products/domain/warehouse";

/** Initial limit, adjustable: the longest code or text worth looking up. */
export const maxTextLength = 100;
const maxStockIds = 200;

export const chargeStatuses = {
  INVALID_SALE: 400, PAYMENTS_DO_NOT_MATCH: 400, ORDER_ALREADY_EXISTS: 409, TOTAL_CHANGED: 409, REGISTER_CLOSED: 409,
  INSUFFICIENT_STOCK: 422, VARIANT_NOT_FOUND: 422, PAYMENT_METHOD_NOT_FOUND: 422, SELLER_NOT_ACTIVE: 422,
  BRANCH_NOT_ALLOWED: 409, SELLER_NOT_IN_BRANCH: 422,
  INVALID_BUYER: 422, PROFILE_INCOMPLETE: 422, TOKEN_REFUSED: 422, INVOICING_UNAVAILABLE: 422,
  PERSISTENCE_UNAVAILABLE: 503, INVALID_STORED_DATA: 500,
} as const;

/** As the order's own document routes answer them. */
export const voucherStatuses: Readonly<Record<VoucherIssueError["code"], number>> = {
  INVALID_BUYER: 400, INVALID_CUSTOMER: 400, ORDER_NOT_FOUND: 404, INVOICING_UNAVAILABLE: 404,
  ORDER_CHANGED: 409, ORDER_HAS_TAX_DOCUMENT: 409, ORDER_HAS_SALES_NOTE: 409, ORDER_CANCELLED: 409, DOCUMENT_ID_CONFLICT: 409, NOTHING_TO_INVOICE: 409, PROFILE_INCOMPLETE: 409,
  TOKEN_REFUSED: 422, PERSISTENCE_UNAVAILABLE: 503, INVALID_STORED_DATA: 503, INVOICING_MISCONFIGURED: 503,
};

export function toChargeInput(request: ChargeRequest): ChargeInStoreSaleInput {
  const item = ({ variantId, quantity }: ChargeRequest["items"][number]) => ({ variantId: variantId as VariantId, quantity: quantity as PositiveInteger });
  const payment = ({ paymentId, paymentMethodId, amount }: ChargeRequest["payments"][number]): InStorePayment =>
    ({ paymentId: paymentId as PaymentId, paymentMethodId: paymentMethodId as PaymentMethodId, amount });
  const [firstItem, ...items] = request.items;
  const [firstPayment, ...payments] = request.payments;
  return { orderId: request.orderId as OrderId, shiftId: request.shiftId as RegisterShiftId, sellerId: request.sellerId as UserId,
    ...(request.customer ? { customer: toOrderCustomerInput(request.customer) } : {}), items: [item(firstItem!), ...items.map(item)],
    expectedTotal: request.expectedTotal, payments: [payment(firstPayment!), ...payments.map(payment)], voucher: request.voucher };
}

type ReadFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export const readFailureStatus = (code: ReadFailure["code"]) => code === "PERSISTENCE_UNAVAILABLE" ? 503 : 500;

type CatalogVariant = Extract<Awaited<ReturnType<typeof products.readSaleCatalog>>, { success: true }>["data"]["products"][number]["variants"][number];
type Photo = Readonly<{ imageId: string | null }>;
/** The photo addresses in one lookup; a photo that cannot be read is left out and the screen shows the initial. */
async function photosOf(items: readonly Photo[]) {
  const urls = await products.resolveListImages([...new Set(items.flatMap(({ imageId }) => imageId ? [imageId as ImageId] : []))]);
  return ({ imageId }: Photo) => imageId ? urls.get(imageId as ImageId) ?? null : null;
}
const variantJson = (variant: CatalogVariant, imageUrl: string | null): SaleVariant => {
  const { variantId, productId, productName, variantAttributes, sku, unitPrice, available, volumePrices } = variant;
  return { variantId, productId, productName, variantAttributes: { ...variantAttributes }, sku, unitPrice, available, volumePrices: [...volumePrices], imageUrl };
};

/** The units today of up to 200 variants, from the `ids` of the query separated by commas; `null` when they are not that. */
export const stockIdsOf = (ids: string): readonly VariantId[] | null => {
  const asked = z.array(z.uuid()).min(1).max(maxStockIds).safeParse(ids.split(","));
  return asked.success ? asked.data as VariantId[] : null;
};

export async function readSaleStock(scope: StockScope, ids: readonly VariantId[]): Promise<Result<z.infer<typeof stockResponseSchema>, ReadFailure>> {
  const stock = await findSellableVariantStock(scope, [...ids]);
  if (!stock.success) return err({ code: stock.error.code === "PERSISTENCE_UNAVAILABLE" ? stock.error.code : "INVALID_STORED_DATA", message: stock.error.message });
  return ok(stockResponseSchema.parse({ lines: ids.map((variantId) => ({ variantId, available: stock.data.get(variantId) ?? 0 })) }));
}

/** What a code found, as `find` looks it up: the web by SKU, the app also by the label's QR. */
export async function readCodeMatch(find: typeof products.findVariantByCode, scope: StockScope, code: string): Promise<Result<z.infer<typeof codeResponseSchema>, ReadFailure>> {
  const found = await find(scope, code);
  if (!found.success) return found;
  const match = found.data?.status === "sellable"
    ? { status: found.data.status, variant: variantJson(found.data.variant, (await photosOf([found.data.variant]))(found.data.variant)) } : found.data;
  return ok(codeResponseSchema.parse({ match }));
}

const catalogFilterSchema = z.object({ text: z.string().max(maxTextLength), category: z.uuid().nullable(), after: z.uuid().nullable() });
export type CatalogFilter = z.infer<typeof catalogFilterSchema>;
export const catalogFilterOf = (query: Readonly<{ text: unknown; category: unknown; after: unknown }>): CatalogFilter | null => {
  const filter = catalogFilterSchema.safeParse(query);
  return filter.success ? filter.data : null;
};

/** One part of the catalog; the categories come only with the first. */
export async function readCatalog(scope: StockScope, { text, category, after }: CatalogFilter): Promise<Result<z.infer<typeof catalogResponseSchema>, ReadFailure>> {
  const page = await products.readSaleCatalog(scope, { text, categoryId: category as CategoryId | null, after: after as ProductId | null });
  if (!page.success) return page;
  const categories = after ? null : await products.listSaleCategories();
  if (categories && !categories.success) return categories;
  const photoOf = await photosOf(page.data.products.flatMap((product) => [product, ...product.variants]));
  return ok(catalogResponseSchema.parse({ next: page.data.next, categories: categories?.data ?? null,
    products: page.data.products.map(({ productId, name, imageId, options, variants }) =>
      ({ productId, name, imageUrl: photoOf({ imageId }), options, variants: variants.map((variant) => variantJson(variant, photoOf(variant))) })) }));
}
