import { log } from "@core/src/shared/infrastructure/logger";
import { Prisma } from "@prisma/client";
import { catalogResultLimit } from "@shared/catalog-search";
import { err, ok } from "@shared/functional";
import { z } from "zod";
import { isCurrency, type Currency } from "@shared/money";
import type { VariantPricing, VolumePrice } from "@shared/volume-prices";
import { prisma, requireActiveTransaction, getCompanyId, withinReadSnapshot } from "@core/src/shared/infrastructure/persistance";
import { findMainWarehouseId, mainWarehouseStock } from "@core/src/features/products/infrastructure/warehouse-repository";
import { persistenceFailureResult, transactionEndingOrThrow } from "@core/src/shared/infrastructure/persistence-error";
import type { ContainedFailure, TransactionEndingError } from "@core/src/shared/application/contained-failure";
import type { Result } from "@shared/result";
import { loadAttributesOfProducts, loadAttributesOfVariants, savedVariantOrder, type VariantAttributes } from "@core/src/features/products/infrastructure/variant-combinations";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { CatalogItem } from "@core/src/features/products/domain/image-identification";
import { volumePriceRowSchema } from "@core/src/features/products/infrastructure/volume-price-row";

function knownFailure(cause: unknown) {
  return cause instanceof Prisma.PrismaClientKnownRequestError || cause instanceof Prisma.PrismaClientUnknownRequestError || cause instanceof Prisma.PrismaClientInitializationError;
}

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
async function readSaleVariants(ids: readonly string[], product: Prisma.ProductWhereInput) {
  try {
    const { rows, attributes } = await withinReadSnapshot(async () => {
      const rows = await prisma.productVariant.findMany({ where: { id: { in: [...ids] }, status: "active", product }, include: { product: { include: { photos: { where: { position: 0 }, select: { imageId: true } } } }, stocks: { where: { warehouse: { isMain: true } } }, volumePrices: { orderBy: { minQuantity: "asc" } } } });
      return { rows, attributes: await loadAttributesOfVariants(rows.map((row) => row.id)) };
    });
    const items: SaleVariant[] = [];
    for (const row of rows) {
      const item = toCatalogItem(row, attributes);
      const stock = row.stocks[0]?.quantity ?? 0n;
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
export const findSellableVariants = (ids: readonly string[]) => readSaleVariants(ids, { status: "active" });

/** Offered: sellable and not hidden. The buyer's cart and **Continuar** read this. */
export const findOfferedVariants = (ids: readonly string[]) => readSaleVariants(ids, { status: "active", hidden: false });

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

/** Stock operations need the company's main warehouse; without it they fail contained (the operation is in the `main_warehouse_missing` log). */
const mainWarehouseMissing: ContainedFailure = { code: "CONTAINED_FAILURE", errorCode: "INVALID_STORED_DATA", stage: "main_warehouse", message: "The company has no main warehouse" };

export type StockRowMode = "wait" | "skip_locked";
export type StockQuantities = ReadonlyMap<VariantId, unknown>;

/** Locks the stock rows of these variants in variantId order; with "skip_locked" the rows another transaction holds are left out. Raw quantities: the caller validates them. */
export async function lockVariantStock(variantIds: readonly VariantId[], mode: StockRowMode): Promise<Result<StockQuantities, TransactionEndingError | ContainedFailure>> {
  requireActiveTransaction(getCompanyId());
  try {
    const warehouseId = await findMainWarehouseId("lock_stock");
    if (!warehouseId) return err(mainWarehouseMissing);
    const rows = await prisma.$queryRaw<{ variantId: string; quantity: unknown }[]>(Prisma.sql`SELECT "variantId", quantity FROM "WarehouseStock"
      WHERE "warehouseId" = ${warehouseId}::uuid AND "variantId" = ANY(${[...variantIds]}::uuid[]) ORDER BY "variantId" FOR UPDATE${Prisma.raw(mode === "skip_locked" ? " SKIP LOCKED" : "")}`);
    return ok(new Map(rows.map((row) => [row.variantId as VariantId, row.quantity])));
  } catch (cause) { return err(persistenceFailureResult(cause, "Unable to lock stock")); }
}

/** One guarded statement: it decrements every line or none, and returns the number of updated rows (the number of lines, or 0 when any row is short). */
export async function deductStockBulk(lines: readonly Readonly<{ variantId: VariantId; quantity: number }>[]): Promise<Result<number, TransactionEndingError | ContainedFailure>> {
  requireActiveTransaction(getCompanyId());
  try {
    const warehouseId = await findMainWarehouseId("deduct_stock");
    if (!warehouseId) return err(mainWarehouseMissing);
    const need = Prisma.join(lines.map((line) => Prisma.sql`(${line.variantId}::uuid, ${BigInt(line.quantity)}::bigint)`));
    const count = await prisma.$executeRaw`WITH need(v, q) AS (VALUES ${need}),
      short AS (SELECT 1 FROM need LEFT JOIN "WarehouseStock" s ON s."warehouseId" = ${warehouseId}::uuid AND s."variantId" = need.v WHERE s.quantity IS NULL OR s.quantity < need.q)
      UPDATE "WarehouseStock" s SET quantity = s.quantity - need.q FROM need WHERE s."warehouseId" = ${warehouseId}::uuid AND s."variantId" = need.v AND NOT EXISTS (SELECT 1 FROM short)`;
    return ok(count);
  } catch (cause) { return err(persistenceFailureResult(cause, "Unable to deduct stock")); }
}

/** One statement that adds units back to rows the caller already locked; returns the updated row count (the number of lines, fewer when a row is missing). */
export async function restoreStockBulk(lines: readonly Readonly<{ variantId: VariantId; quantity: number }>[]): Promise<Result<number, TransactionEndingError | ContainedFailure>> {
  requireActiveTransaction(getCompanyId());
  try {
    const warehouseId = await findMainWarehouseId("restore_stock");
    if (!warehouseId) return err(mainWarehouseMissing);
    const back = Prisma.join(lines.map((line) => Prisma.sql`(${line.variantId}::uuid, ${BigInt(line.quantity)}::bigint)`));
    const count = await prisma.$executeRaw`WITH back(v, q) AS (VALUES ${back}) UPDATE "WarehouseStock" s SET quantity = s.quantity + back.q FROM back WHERE s."warehouseId" = ${warehouseId}::uuid AND s."variantId" = back.v`;
    return ok(count);
  } catch (cause) { return err(persistenceFailureResult(cause, "Unable to restore stock")); }
}

/** Current stock without lock and without a status filter: inactive variants count. Raw quantities: the caller validates them. */
export async function findVariantStock(variantIds: readonly VariantId[]): Promise<Result<StockQuantities, TransactionEndingError>> {
  try {
    const rows = await prisma.$queryRaw<{ variantId: string; quantity: unknown }[]>(Prisma.sql`SELECT s."variantId", s.quantity FROM ${mainWarehouseStock} WHERE s."variantId" = ANY(${[...variantIds]}::uuid[])`);
    return ok(new Map(rows.map((row) => [row.variantId as VariantId, row.quantity])));
  } catch (cause) { return err(transactionEndingOrThrow(cause, "Unable to read stock")); }
}

/** Stock of the given variants that are active in an active product (the `findSellableVariants` filter); a sellable variant without a stock row reads 0, and an unsellable one is absent. */
export async function findSellableVariantStock(variantIds: readonly VariantId[]) {
  try {
    const rows = await prisma.$queryRaw<{ variantId: string; quantity: bigint | null }[]>(Prisma.sql`SELECT v.id AS "variantId", s.quantity FROM "ProductVariant" v
      JOIN "Product" p ON p.id = v."productId" AND p."companyId" = v."companyId"
      LEFT JOIN ${mainWarehouseStock} ON s."variantId" = v.id AND s."companyId" = v."companyId"
      WHERE v.id = ANY(${[...variantIds]}::uuid[]) AND v.status = 'active' AND p.status = 'active'`);
    const stock = new Map<VariantId, number>();
    for (const row of rows) {
      const quantity = row.quantity ?? 0n;
      if (quantity < 0n || quantity > BigInt(Number.MAX_SAFE_INTEGER)) {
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

export async function restoreProductStock(variantId: VariantId, quantity: number) {
  try {
    // One statement per line: the main warehouse is resolved inside the UPDATE, and looked up again only to log it when no row changed.
    const count = await prisma.$executeRaw(Prisma.sql`UPDATE "WarehouseStock" SET quantity = quantity + ${BigInt(quantity)}::bigint
      WHERE "warehouseId" = (SELECT id FROM "Warehouse" WHERE "companyId" = ${getCompanyId()}::uuid AND "isMain") AND "variantId" = ${variantId}::uuid`);
    if (count !== 1) {
      await findMainWarehouseId("restore_stock");
      return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to restore stock" });
    }
    return ok<null>(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_restore_product_stock", err: cause }, "unable_to_restore_product_stock");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to restore stock" });
  }
}

/** `inStock` keeps the products with at least one active variant in stock, still shown with all their active variants. */
export async function searchSaleCatalog(search: string, variantIds?: readonly string[], filter: Readonly<{ inStock: boolean }> = { inStock: false }) {
  try {
    const variantFilter = { status: "active" as const, ...(variantIds ? { id: { in: [...variantIds] } } : {}) };
    const productVariantFilter = filter.inStock ? { ...variantFilter, stocks: { some: { quantity: { gt: 0 }, warehouse: { isMain: true } } } } : variantFilter;
    const { rows, attributes } = await withinReadSnapshot(async () => {
      const rows = await prisma.product.findMany({ where: { status: "active", variants: { some: productVariantFilter }, ...(variantIds
        ? {}
        : { name: { contains: search.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const } }) },
        orderBy: { name: "asc" }, ...(variantIds ? {} : { take: catalogResultLimit }),
        include: { variants: { where: variantFilter, include: { stocks: { where: { warehouse: { isMain: true } } }, volumePrices: { orderBy: { minQuantity: "asc" } } } } } });
      const productIds = rows.map((row) => row.id);
      const bySavedOrder = await savedVariantOrder(productIds);
      return { rows: rows.map((row) => ({ ...row, variants: [...row.variants].sort(bySavedOrder) })), attributes: await loadAttributesOfProducts(productIds, true) };
    });
    if (rows.some((row) => row.variants.some((variant) => !variant.stocks[0] || variant.stocks[0].quantity < 0n || variant.stocks[0].quantity > BigInt(Number.MAX_SAFE_INTEGER)))) {
      log.error({ event: "invalid_stored_sale_catalog" }, "invalid_stored_sale_catalog");
      return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read catalog" });
    }
    const invalidTier = rows.flatMap((row) => row.variants).find((variant) => variant.volumePrices.some((tier) =>
      !volumePriceRowSchema.safeParse({ minQuantity: tier.minQuantity, unitPrice: tier.unitPrice.toNumber() }).success));
    if (invalidTier) {
      log.error({ event: "invalid_stored_volume_price", variantId: invalidTier.id, stage: "sale_catalog" }, "invalid_stored_volume_price");
      return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read catalog" });
    }
    return ok(rows.map((row) => ({ id: row.id, name: row.name, currency: row.currency,
      variants: row.variants.map((variant) => ({ id: variant.id, attributes: { ...attributes.get(variant.id) }, sku: variant.sku,
        price: variant.salePrice.toNumber(), stock: Number(variant.stocks[0].quantity),
        volumePrices: variant.volumePrices.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: tier.unitPrice.toNumber() })) })) })));
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_search_sale_catalog", err: cause }, "unable_to_search_sale_catalog");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to search catalog" });
  }
}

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
