import { log } from "@core/src/shared/infrastructure/logger";
import { Prisma } from "@prisma/client";
import { catalogResultLimit } from "@shared/catalog-search";
import { err, ok } from "@shared/functional";
import { z } from "zod";
import { isCurrency, type Currency } from "@shared/money";
import type { VariantPricing, VolumePrice } from "@shared/volume-prices";
import { getCompanyId, prisma, withinReadSnapshot } from "@core/src/shared/infrastructure/persistance";
import { stockIn } from "@core/src/features/products/infrastructure/warehouse-repository";
import type { StockScope, WarehouseId } from "@core/src/features/products/domain/warehouse";
import { transactionEndingOrThrow } from "@core/src/shared/infrastructure/persistence-error";
import type { TransactionEndingError } from "@core/src/shared/application/contained-failure";
import type { Result } from "@shared/result";
import { loadAttributesOfProducts, loadAttributesOfVariants, savedVariantOrder, type VariantAttributes } from "@core/src/features/products/infrastructure/variant-combinations";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { CatalogItem } from "@core/src/features/products/domain/image-identification";
import { volumePriceRowSchema } from "@core/src/features/products/infrastructure/volume-price-row";

function knownFailure(cause: unknown) {
  return cause instanceof Prisma.PrismaClientKnownRequestError || cause instanceof Prisma.PrismaClientUnknownRequestError || cause instanceof Prisma.PrismaClientInitializationError;
}

const unitsOf = (stocks: readonly Readonly<{ quantity: bigint }>[]) => stocks.reduce((total, stock) => total + stock.quantity, 0n);
const storable = (quantity: bigint) => quantity >= 0n && quantity <= BigInt(Number.MAX_SAFE_INTEGER);

type SellableRow = Prisma.ProductVariantGetPayload<{ include: { product: true } }>;

function toCatalogItem(row: SellableRow, attributes: VariantAttributes): CatalogItem | null {
  if (!isCurrency(row.product.currency)) return null;
  return { variantId: row.id as VariantId, productName: row.product.name, variantAttributes: { ...attributes.get(row.id) }, sku: row.sku,
    unitPrice: { amount: row.salePrice.toNumber(), currency: row.product.currency } };
}

/** The products-side row of the sale reads only: the reading, QR and pending item types stay free of tiers. */
export type SaleVariant = CatalogItem & Readonly<{ productId: string; imageId: string | null; available: number; volumePrices: readonly VolumePrice[] }>;

/** Stored tiers of one variant as money of the product's currency; an invalid stored tier makes the whole read INVALID_STORED_DATA. */
function toVolumePrices(variantId: string, tiers: readonly Readonly<{ minQuantity: number; unitPrice: Prisma.Decimal }>[], currency: Currency): readonly VolumePrice[] | null {
  const prices: VolumePrice[] = [];
  for (const tier of tiers) {
    const parsed = volumePriceRowSchema.safeParse({ minQuantity: tier.minQuantity, unitPrice: tier.unitPrice.toNumber() });
    if (!parsed.success) { log.error({ event: "invalid_stored_volume_price", variantId, stage: "sale_read" }, "invalid_stored_volume_price"); return null; }
    prices.push({ minQuantity: parsed.data.minQuantity, unitPrice: { amount: parsed.data.unitPrice, currency } });
  }
  return prices;
}

/** Active variants of active products with their current stock, read without lock: nothing is reserved. `product` narrows which products qualify. */
async function readSaleVariants(scope: StockScope, ids: readonly string[], product: Prisma.ProductWhereInput) {
  try {
    const { rows, attributes } = await withinReadSnapshot(async () => {
      const rows = await prisma.productVariant.findMany({ where: { id: { in: [...ids] }, status: "active", product }, include: { product: { include: { photos: { where: { position: 0 }, select: { imageId: true } } } }, stocks: { where: { warehouseId: { in: [...scope] } } }, volumePrices: { orderBy: { minQuantity: "asc" } } } });
      return { rows, attributes: await loadAttributesOfVariants(rows.map((row) => row.id)) };
    });
    const items: SaleVariant[] = [];
    for (const row of rows) {
      const item = toCatalogItem(row, attributes);
      const stock = unitsOf(row.stocks);
      if (!item) {
        log.error({ event: "invalid_stored_sale_variant", variantId: row.id }, "invalid_stored_sale_variant");
        return err({ code: "INVALID_STORED_DATA" as const, message: "Unable to read catalog" });
      }
      const volumePrices = toVolumePrices(row.id, row.volumePrices, item.unitPrice.currency);
      if (!volumePrices) return err({ code: "INVALID_STORED_DATA" as const, message: "Unable to read catalog" });
      items.push({ ...item, productId: row.productId, imageId: row.photoId ?? row.product.photos[0]?.imageId ?? null, available: stock > 99n ? 99 : Number(stock), volumePrices });
    }
    return ok<readonly SaleVariant[]>(items);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_sale_variants", err: cause }, "unable_to_read_sale_variants");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read catalog" });
  }
}

/** Sellable: the seller can sell it. Hidden products are included: Nueva venta, the point of sale and the order editor ignore visibility. */
export const findSellableVariants = (scope: StockScope, ids: readonly string[]) => readSaleVariants(scope, ids, { status: "active" });

/** Offered: sellable and not hidden. The buyer's cart and **Continuar** read this. */
export const findOfferedVariants = (scope: StockScope, ids: readonly string[]) => readSaleVariants(scope, ids, { status: "active", hidden: false });

export async function findSellableVariantsByQrCodes(codes: readonly string[]) {
  try {
    const { rows, attributes } = await withinReadSnapshot(async () => {
      const rows = await prisma.productVariant.findMany({ where: { qrCode: { in: [...codes] }, status: "active", product: { status: "active" } }, include: { product: true } });
      return { rows, attributes: await loadAttributesOfVariants(rows.map((row) => row.id)) };
    });
    const items: Array<CatalogItem & Readonly<{ qrCode: string; productId: string }>> = [];
    for (const row of rows) {
      const item = toCatalogItem(row, attributes);
      // Una variante corrupta no debe bloquear las demás ni reintentarse: se omite como si no existiera.
      if (!item) { log.error({ event: "invalid_stored_sale_variant", variantId: row.id }, "invalid_stored_sale_variant"); continue; }
      items.push({ ...item, qrCode: row.qrCode, productId: row.productId });
    }
    return ok(items);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_sale_variants_by_qr_code", err: cause }, "unable_to_read_sale_variants_by_qr_code");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read catalog" });
  }
}

export type StockQuantities = ReadonlyMap<VariantId, unknown>;

/** The stock of each warehouse by variant; a variant without a row in a warehouse is absent from its map. */
export type StockByWarehouse = ReadonlyMap<WarehouseId, StockQuantities>;

/** Current stock of these warehouses without lock and without a status filter: inactive variants count. One statement; raw quantities: the caller validates them. */
export async function findVariantStock(warehouseIds: readonly WarehouseId[], variantIds: readonly VariantId[]): Promise<Result<StockByWarehouse, TransactionEndingError>> {
  try {
    const rows = await prisma.$queryRaw<{ warehouseId: string; variantId: string; quantity: unknown }[]>(Prisma.sql`SELECT "warehouseId", "variantId", quantity FROM "WarehouseStock"
      WHERE "companyId" = ${getCompanyId()}::uuid AND "warehouseId" = ANY(${[...warehouseIds]}::uuid[]) AND "variantId" = ANY(${[...variantIds]}::uuid[])`);
    const stock = new Map<WarehouseId, Map<VariantId, unknown>>(warehouseIds.map((id) => [id, new Map()]));
    for (const row of rows) stock.get(row.warehouseId as WarehouseId)!.set(row.variantId as VariantId, row.quantity);
    return ok<StockByWarehouse>(stock);
  } catch (cause) { return err(transactionEndingOrThrow(cause, "Unable to read stock")); }
}

/** Stock of the given variants that are active in an active product (the `findSellableVariants` filter); a sellable variant without a stock row reads 0, and an unsellable one is absent. */
export async function findSellableVariantStock(scope: StockScope, variantIds: readonly VariantId[]) {
  try {
    const rows = await prisma.$queryRaw<{ variantId: string; quantity: bigint }[]>(Prisma.sql`SELECT v.id AS "variantId", s.quantity FROM "ProductVariant" v
      JOIN "Product" p ON p.id = v."productId" AND p."companyId" = v."companyId"
      CROSS JOIN ${stockIn(scope)}
      WHERE v.id = ANY(${[...variantIds]}::uuid[]) AND v.status = 'active' AND p.status = 'active'`);
    const stock = new Map<VariantId, number>();
    for (const row of rows) {
      const quantity = row.quantity;
      if (!storable(quantity)) {
        log.error({ event: "invalid_stored_variant_stock", variantId: row.variantId }, "invalid_stored_variant_stock");
        return err({ code: "INVALID_STORED_DATA" as const, message: "Unable to read stock" });
      }
      stock.set(row.variantId as VariantId, Number(quantity));
    }
    return ok<ReadonlyMap<VariantId, number>>(stock);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_sellable_variant_stock", err: cause }, "unable_to_read_sellable_variant_stock");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read stock" });
  }
}

/** What the sale catalog is asked for: a search by name, or some variants or products by id. */
type SaleCatalogRead = Readonly<{ scope: StockScope; search: string; variantIds?: readonly string[]; productIds?: readonly string[]; inStock: boolean;
  /** The picker of the app: without hidden products, and with each product's first photo. */
  picker: boolean }>;

async function readSaleProducts({ scope, search, variantIds, productIds: onlyIds, inStock, picker }: SaleCatalogRead) {
  try {
    const variantFilter = { status: "active" as const, ...(variantIds ? { id: { in: [...variantIds] } } : {}) };
    const productVariantFilter = inStock ? { ...variantFilter, stocks: { some: { quantity: { gt: 0 }, warehouseId: { in: [...scope] } } } } : variantFilter;
    const byId = variantIds !== undefined || onlyIds !== undefined;
    const { rows, attributes } = await withinReadSnapshot(async () => {
      const rows = await prisma.product.findMany({ where: { status: "active", variants: { some: productVariantFilter }, ...(picker ? { hidden: false } : {}),
        ...(onlyIds ? { id: { in: [...onlyIds] } } : variantIds ? {} : { name: { contains: search.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const } }) },
        orderBy: { name: "asc" }, ...(byId ? {} : { take: catalogResultLimit }),
        include: { ...(picker ? { photos: { where: { position: 0 }, select: { imageId: true } } } : {}),
          variants: { where: variantFilter, include: { stocks: { where: { warehouseId: { in: [...scope] } } }, volumePrices: { orderBy: { minQuantity: "asc" } } } } } });
      const productIds = rows.map((row) => row.id);
      const bySavedOrder = await savedVariantOrder(productIds);
      return { rows: rows.map((row) => ({ ...row, variants: [...row.variants].sort(bySavedOrder) })), attributes: await loadAttributesOfProducts(productIds, true) };
    });
    if (rows.some((row) => row.variants.some((variant) => !storable(unitsOf(variant.stocks))))) {
      log.error({ event: "invalid_stored_sale_catalog" }, "invalid_stored_sale_catalog");
      return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read catalog" });
    }
    const invalidTier = rows.flatMap((row) => row.variants).find((variant) => variant.volumePrices.some((tier) =>
      !volumePriceRowSchema.safeParse({ minQuantity: tier.minQuantity, unitPrice: tier.unitPrice.toNumber() }).success));
    if (invalidTier) {
      log.error({ event: "invalid_stored_volume_price", variantId: invalidTier.id, stage: "sale_catalog" }, "invalid_stored_volume_price");
      return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read catalog" });
    }
    return ok(rows.map((row) => ({ product: { id: row.id, name: row.name, currency: row.currency,
      variants: row.variants.map((variant) => ({ id: variant.id, attributes: { ...attributes.get(variant.id) }, sku: variant.sku,
        price: variant.salePrice.toNumber(), stock: Number(unitsOf(variant.stocks)),
        volumePrices: variant.volumePrices.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: tier.unitPrice.toNumber() })) })) },
      imageId: row.photos?.[0]?.imageId ?? null })));
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_search_sale_catalog", err: cause }, "unable_to_search_sale_catalog");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to search catalog" });
  }
}

/** `inStock` keeps the products with at least one active variant in stock, still shown with all their active variants. */
export async function searchSaleCatalog(scope: StockScope, search: string, variantIds?: readonly string[], filter: Readonly<{ inStock: boolean }> = { inStock: false }) {
  const found = await readSaleProducts({ scope, search, variantIds, inStock: filter.inStock, picker: false });
  return found.success ? ok(found.data.map(({ product }) => product)) : found;
}

/** The picker view of the sale catalog: the first products that match the search, or the given ones. */
export type PickerCatalogQuery = Readonly<{ search: string }> | Readonly<{ productIds: readonly ProductId[] }>;
export const searchPickerCatalog = (scope: StockScope, query: PickerCatalogQuery) =>
  readSaleProducts({ scope, search: "search" in query ? query.search : "", ...("productIds" in query ? { productIds: query.productIds } : {}), inStock: false, picker: true });

/** The product of each variant, in one query; a variant that does not exist is simply absent from the map. */
export async function findProductIdsOfVariants(variantIds: readonly VariantId[]) {
  try {
    const rows = await prisma.productVariant.findMany({ where: { id: { in: [...variantIds] } }, select: { id: true, productId: true } });
    return ok<ReadonlyMap<VariantId, ProductId>>(new Map(rows.map((row) => [row.id as VariantId, row.productId as ProductId])));
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_product_ids_of_variants", err: cause }, "unable_to_read_product_ids_of_variants");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read catalog" });
  }
}

const pricingRowSchema = z.strictObject({ variantId: z.uuid(), currency: z.string(), salePrice: z.instanceof(Prisma.Decimal), tiers: z.array(volumePriceRowSchema).nullable() });
export type VariantPricingError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

/**
 * Sale price and tiers of these variants in one raw statement, any variant and product status, scoped by the caller's tenant (RLS):
 * a variant of another company or a missing one is absent. The filter is plain uuid equality, so it stays an index condition.
 */
export async function findVariantPricing(ids: readonly VariantId[]): Promise<Result<ReadonlyMap<VariantId, VariantPricing>, VariantPricingError>> {
  try {
    const rows = await withinReadSnapshot(() => prisma.$queryRaw<unknown[]>(Prisma.sql`SELECT v.id AS "variantId", p.currency AS currency, v."salePrice" AS "salePrice",
      json_agg(json_build_object('minQuantity', t."minQuantity", 'unitPrice', t."unitPrice") ORDER BY t."minQuantity") FILTER (WHERE t."variantId" IS NOT NULL) AS tiers
      FROM "ProductVariant" v
      JOIN "Product" p ON (p."companyId", p.id) = (v."companyId", v."productId")
      LEFT JOIN "ProductVariantVolumePrice" t ON (t."companyId", t."variantId") = (v."companyId", v.id)
      WHERE v.id = ANY(${[...ids]}::uuid[])
      GROUP BY v.id, p.currency, v."salePrice"`));
    const pricing = new Map<VariantId, VariantPricing>();
    for (const raw of rows) {
      const row = pricingRowSchema.safeParse(raw);
      if (!row.success || !isCurrency(row.data.currency)) {
        log.error({ event: "invalid_stored_volume_price", variantId: (raw as { variantId?: unknown }).variantId, stage: "variant_pricing" }, "invalid_stored_volume_price");
        return err({ code: "INVALID_STORED_DATA" as const, message: "Unable to read pricing" });
      }
      const currency = row.data.currency;
      pricing.set(row.data.variantId as VariantId, { salePrice: { amount: row.data.salePrice.toNumber(), currency },
        volumePrices: (row.data.tiers ?? []).map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: { amount: tier.unitPrice, currency } })) });
    }
    return ok<ReadonlyMap<VariantId, VariantPricing>>(pricing);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_variant_pricing", errorCode: "PERSISTENCE_UNAVAILABLE", variantCount: ids.length, err: cause }, "unable_to_read_variant_pricing");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read pricing" });
  }
}

/** At most this many results of the sale screen's search (initial value, adjustable). */
export const saleSearchLimit = 20;

export type SaleSearch = Readonly<{ variants: readonly SaleVariant[]; hasMore: boolean }>;
export type ScannedVariant = Readonly<{ status: "sellable"; variant: SaleVariant }> | Readonly<{ status: "deactivated"; name: string }>;

function unreadableCatalog(cause: unknown, event: string) {
  if (!knownFailure(cause)) throw cause;
  log.error({ event, err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read catalog" });
}

/**
 * The sellable variants whose product name or SKU contains the text, hidden products included, one row per variant: the first
 * `saleSearchLimit` by product name, and whether there are more.
 */
export async function searchSaleVariants(scope: StockScope, text: string) {
  const query = text.trim();
  if (!query) return ok<SaleSearch>({ variants: [], hasMore: false });
  const contains = { contains: query.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const };
  try {
    const { ids, bySavedOrder, productOf } = await withinReadSnapshot(async () => {
      const rows = await prisma.productVariant.findMany({ where: { companyId: getCompanyId() ?? "", status: "active", product: { status: "active" },
        OR: [{ product: { name: contains } }, { sku: contains }] }, select: { id: true, productId: true },
        orderBy: [{ product: { name: "asc" } }, { productId: "asc" }, { id: "asc" }], take: saleSearchLimit + 1 });
      return { ids: rows.map((row) => row.id), productOf: new Map(rows.map((row) => [row.id, row.productId])),
        bySavedOrder: await savedVariantOrder([...new Set(rows.map((row) => row.productId))]) };
    });
    const found = await findSellableVariants(scope, ids.slice(0, saleSearchLimit));
    if (!found.success) return found;
    const byId = new Map(found.data.map((variant) => [variant.variantId as string, variant]));
    // The query's product order, with the variants of each product in their saved order.
    const products = [...new Set(ids.map((id) => productOf.get(id)))];
    const ordered = products.flatMap((productId) => ids.slice(0, saleSearchLimit).filter((id) => productOf.get(id) === productId).sort((a, b) => bySavedOrder({ id: a }, { id: b })));
    return ok<SaleSearch>({ variants: ordered.flatMap((id) => byId.get(id) ?? []), hasMore: ids.length > saleSearchLimit });
  } catch (cause) { return unreadableCatalog(cause, "unable_to_search_sale_variants"); }
}

/** The variant whose SKU is exactly the code, ignoring case and surrounding spaces; never a partial match. `null` when no variant has it. */
export async function findVariantByCode(scope: StockScope, code: string) {
  try {
    // The expressions of the unique SKU index, so at most one row.
    const rows = await prisma.$queryRaw<{ id: string; productName: string; sellable: boolean }[]>(Prisma.sql`SELECT v.id, p.name AS "productName",
      (v.status = 'active' AND p.status = 'active') AS sellable FROM "ProductVariant" v
      JOIN "Product" p ON p.id = v."productId" AND p."companyId" = v."companyId"
      WHERE v."companyId" = ${getCompanyId()}::uuid AND v.sku IS NOT NULL AND lower(btrim(v.sku)) = lower(btrim(${code}))`);
    const row = rows[0];
    if (!row) return ok<ScannedVariant | null>(null);
    if (!row.sellable) {
      const label = Object.values((await loadAttributesOfVariants([row.id])).get(row.id) ?? {}).join(" / ");
      return ok<ScannedVariant | null>({ status: "deactivated", name: label ? `${row.productName} · ${label}` : row.productName });
    }
    const found = await findSellableVariants(scope, [row.id]);
    if (!found.success) return found;
    return ok<ScannedVariant | null>(found.data[0] ? { status: "sellable", variant: found.data[0] } : null);
  } catch (cause) { return unreadableCatalog(cause, "unable_to_find_variant_by_code"); }
}
