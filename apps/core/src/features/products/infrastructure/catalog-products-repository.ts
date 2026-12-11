import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import { currencies } from "@shared/money";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, withinReadSnapshot } from "@core/src/shared/infrastructure/persistance";
import { loadAttributesOfProducts, savedVariantOrder, type VariantAttributes } from "@core/src/features/products/infrastructure/variant-combinations";
import type { CatalogProductRepository, StoredCategoryCard } from "@core/src/features/products/application/catalog-products";
import type { StoredCatalogCard, StoredCatalogProduct } from "@core/src/features/products/domain/catalog-product";
import { categoryLimits, type CategoryId } from "@core/src/features/products/domain/category";
import { volumePriceRowSchema } from "@core/src/features/products/infrastructure/volume-price-row";
import type { ImageId, ProductId, VariantId } from "@core/src/features/products/domain/product";

/** Counts code points like the domain parser and the database check, not UTF-16 units: a name with an emoji must still read. */
const categoryNameSchema = z.string().min(1).refine((name) => [...name].length <= categoryLimits.nameLength);
const variantSchema = z.object({ id: z.string().transform((value) => value as VariantId), attributes: z.record(z.string(), z.string()),
  salePrice: z.number().nonnegative(), stock: z.number().int().nonnegative(), volumePrices: z.array(volumePriceRowSchema) });
const storedSchema = z.object({
  id: z.string().transform((value) => value as ProductId), name: z.string(), description: z.string().nullable(),
  photoIds: z.array(z.string().transform((value) => value as ImageId)), currency: z.enum(currencies),
  options: z.array(z.object({ name: z.string(), values: z.array(z.object({ name: z.string(), photoIds: z.array(z.string().transform((value) => value as ImageId)) })) })),
  variants: z.tuple([variantSchema], variantSchema),
  categories: z.array(z.object({ id: z.uuid().transform((value) => value as CategoryId), name: categoryNameSchema })).max(categoryLimits.perProduct),
});
const categoryRowSchema = z.object({ id: z.uuid().nullable(), name: categoryNameSchema.nullable(), count: z.number().int().nonnegative() });
const cardSchema = z.object({
  id: z.string().transform((value) => value as ProductId), name: z.string(),
  imageId: z.string().transform((value) => value as ImageId).nullable(), currency: z.enum(currencies),
  minPrice: z.number().nonnegative(), maxPrice: z.number().nonnegative(), soldOut: z.boolean(),
});
const sectionCardSchema = cardSchema.extend({ categoryId: z.uuid().transform((value) => value as CategoryId) });
type CardRow = Readonly<{ id: string; name: string; imageId: string | null; currency: string; minPrice: Prisma.Decimal; maxPrice: Prisma.Decimal; soldOut: boolean }>;

/** The one definition of «offered» for the raw statements (`list`, `listCategories`, `listNewestPerCategory`); `p` is the Product alias. */
const offeredSql = (currency: string) => Prisma.sql`p.status = 'active' AND NOT p.hidden AND p.currency = ${currency}
  AND EXISTS (SELECT 1 FROM "ProductVariant" v WHERE v."companyId" = p."companyId" AND v."productId" = p.id AND v.status = 'active')`;
const offered = { status: "active", hidden: false, variants: { some: { status: "active" } } } as const;
const include = {
  variants: { where: { status: "active" }, include: { stock: true, volumePrices: { orderBy: { minQuantity: "asc" } } }, orderBy: { id: "asc" } },
  photos: { orderBy: { position: "asc" }, select: { imageId: true } },
} as const;
type Row = Prisma.ProductGetPayload<{ include: typeof include }>;
const valueInclude = { include: { photos: { orderBy: { position: "asc" }, select: { imageId: true } } }, orderBy: { position: "asc" } } as const;
type Option = Prisma.ProductOptionGetPayload<{ include: { values: typeof valueInclude } }>;

function parseRow(row: Row, attributes: VariantAttributes, options: readonly Option[], categories: unknown): StoredCatalogProduct | null {
  const parsed = storedSchema.safeParse({ ...row, categories, photoIds: row.photos.map((photo) => photo.imageId), options: options.map(({ name, values }) => ({ name, values: values.map((value) => ({ name: value.name, photoIds: value.photos.map((photo) => photo.imageId) })) })), variants: row.variants.map((variant) => ({ id: variant.id, attributes: attributes.get(variant.id) ?? {},
    salePrice: variant.salePrice.toNumber(), stock: variant.stock && variant.stock.quantity <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(variant.stock.quantity) : null,
    volumePrices: variant.volumePrices.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: tier.unitPrice.toNumber() })) })) });
  return parsed.success ? parsed.data : null;
}

const unavailable = (operation: string, cause: unknown) => {
  log.error({ event: "unable_to_read_catalog", companyId: getCompanyId(), operation, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_catalog");
  return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read catalog" });
};
const invalid = (operation: string) => {
  log.error({ event: "unable_to_read_catalog", companyId: getCompanyId(), operation, errorCode: "INVALID_STORED_DATA" }, "unable_to_read_catalog");
  return err({ code: "INVALID_STORED_DATA" as const, message: "Stored catalog data is invalid" });
};

export const catalogProductRepository: CatalogProductRepository = {
  async list({ currency, search, categoryId, offset, limit }) {
    const companyId = getCompanyId();
    const pattern = search === null ? null : `%${search.replace(/[\\%_]/g, "\\$&")}%`;
    let rows: CardRow[];
    try {
      // The page is cut first, with a semi-join on the active variants, so the aggregates below run for one page of products
      // and not for every product of the company; the primary photo joins the same page, not the whole catalog. They are SQL aggregates, so the cost does not grow with the variants per product.
      rows = await prisma.$queryRaw<CardRow[]>(Prisma.sql`SELECT p.id, p.name, pp."imageId", p.currency,
          a."minPrice", a."maxPrice", COALESCE(a."inStock", false) = false AS "soldOut"
        FROM (SELECT p.id, p.name, p.currency, p."companyId", p."createdAt" FROM "Product" p
          WHERE p."companyId" = ${companyId}::uuid AND ${offeredSql(currency)}
            ${categoryId === null ? Prisma.empty : Prisma.sql`AND EXISTS (SELECT 1 FROM "ProductCategoryAssignment" a
              WHERE a."companyId" = p."companyId" AND a."productId" = p.id AND a."categoryId" = ${categoryId}::uuid)`}
            ${pattern === null ? Prisma.empty : Prisma.sql`AND unaccent(lower(p.name)) LIKE unaccent(lower(${pattern}))`}
          ORDER BY p."createdAt" DESC, p.id ASC LIMIT ${limit + 1} OFFSET ${offset}) p
        LEFT JOIN "ProductPhoto" pp ON pp."companyId" = p."companyId" AND pp."productId" = p.id AND pp.position = 0
        CROSS JOIN LATERAL (SELECT min(v."salePrice") AS "minPrice", max(v."salePrice") AS "maxPrice", bool_or(s.quantity > 0) AS "inStock"
          FROM "ProductVariant" v LEFT JOIN "ProductStock" s ON s."companyId" = v."companyId" AND s."variantId" = v.id
          WHERE v."companyId" = p."companyId" AND v."productId" = p.id AND v.status = 'active') a
        ORDER BY p."createdAt" DESC, p.id ASC`);
    } catch (cause) {
      return unavailable("list_catalog_products", cause);
    }
    const parsed = rows.slice(0, limit).map((row) => cardSchema.safeParse({ ...row, minPrice: new Prisma.Decimal(row.minPrice).toNumber(), maxPrice: new Prisma.Decimal(row.maxPrice).toNumber() }));
    const cards: StoredCatalogCard[] = parsed.flatMap((result) => result.success ? [result.data] : []);
    if (cards.length !== parsed.length) return invalid("list_catalog_products");
    return ok({ rows: cards, hasMore: rows.length > limit });
  },
  async listNewestPerCategory({ currency, categoryIds, perCategory }) {
    const companyId = getCompanyId();
    let rows: (CardRow & { categoryId: string })[];
    try {
      // The inner LATERAL walks one category's assignments and keeps its newest `perCategory`; the card aggregates then run for at most
      // categories x perCategory products. `ord` keeps the requested order of the categories.
      rows = await prisma.$queryRaw<typeof rows>(Prisma.sql`SELECT s."categoryId", p.id, p.name, pp."imageId", p.currency,
          a."minPrice", a."maxPrice", COALESCE(a."inStock", false) = false AS "soldOut"
        FROM unnest(${[...categoryIds]}::uuid[]) WITH ORDINALITY AS s("categoryId", ord)
        CROSS JOIN LATERAL (
          SELECT p.id, p.name, p.currency, p."companyId", p."createdAt"
          FROM "ProductCategoryAssignment" ca
          JOIN "Product" p ON p."companyId" = ca."companyId" AND p.id = ca."productId"
          WHERE ca."companyId" = ${companyId}::uuid AND ca."categoryId" = s."categoryId" AND ${offeredSql(currency)}
          ORDER BY p."createdAt" DESC, p.id ASC LIMIT ${perCategory}) p
        LEFT JOIN "ProductPhoto" pp ON pp."companyId" = p."companyId" AND pp."productId" = p.id AND pp.position = 0
        CROSS JOIN LATERAL (SELECT min(v."salePrice") AS "minPrice", max(v."salePrice") AS "maxPrice", bool_or(st.quantity > 0) AS "inStock"
          FROM "ProductVariant" v LEFT JOIN "ProductStock" st ON st."companyId" = v."companyId" AND st."variantId" = v.id
          WHERE v."companyId" = p."companyId" AND v."productId" = p.id AND v.status = 'active') a
        ORDER BY s.ord, p."createdAt" DESC, p.id ASC`);
    } catch (cause) {
      return unavailable("list_catalog_sections", cause);
    }
    const parsed = rows.map((row) => sectionCardSchema.safeParse({ ...row, minPrice: new Prisma.Decimal(row.minPrice).toNumber(), maxPrice: new Prisma.Decimal(row.maxPrice).toNumber() }));
    const cards: StoredCategoryCard[] = parsed.flatMap((result) => result.success ? [result.data] : []);
    return cards.length === parsed.length ? ok(cards) : invalid("list_catalog_sections");
  },
  async listCategories({ currency, requestedId }) {
    const companyId = getCompanyId();
    let rows: { id: string | null; name: string | null; count: number }[];
    try {
      // One statement: the store total plus one count per category, over the same predicate the page statement filters with.
      // The uncorrelated EXISTS is an InitPlan, so a store without categories never scans its products for the total.
      rows = await prisma.$queryRaw<typeof rows>(Prisma.sql`WITH offered AS (
          SELECT p.id FROM "Product" p
          WHERE p."companyId" = ${companyId}::uuid AND ${offeredSql(currency)})
        SELECT NULL::uuid AS id, NULL::text AS name, count(*)::int AS count FROM offered
        WHERE EXISTS (SELECT 1 FROM "ProductCategory" WHERE "companyId" = ${companyId}::uuid)
        UNION ALL
        SELECT c.id, c.name, count(o.id)::int AS count
        FROM "ProductCategory" c
        LEFT JOIN "ProductCategoryAssignment" a ON a."companyId" = c."companyId" AND a."categoryId" = c.id
        LEFT JOIN offered o ON o.id = a."productId"
        WHERE c."companyId" = ${companyId}::uuid
        GROUP BY c.id, c.name
        HAVING count(o.id) > 0 OR c.id = ${requestedId}::uuid`);
    } catch (cause) {
      return unavailable("list_catalog_categories", cause);
    }
    const parsed = rows.map((row) => categoryRowSchema.safeParse(row));
    if (parsed.some((result) => !result.success)) return invalid("list_catalog_categories");
    const entries = parsed.flatMap((result) => result.success ? [result.data] : []);
    const categories = entries.flatMap(({ id, name, count }) => id && name ? [{ id: id as CategoryId, name, count }] : []);
    return ok({ total: entries.find(({ id }) => id === null)?.count ?? 0, categories: categories.filter(({ count }) => count > 0),
      requested: categories.find(({ id }) => id === requestedId) ?? null });
  },
  async find(id, currency) {
    let row: Row | null;
    let categories: { id: string; name: string }[];
    let attributes: VariantAttributes;
    let options: Option[];
    try {
      ({ row, attributes, options, categories } = await withinReadSnapshot(async () => {
        const row = await prisma.product.findFirst({ where: { id, currency, ...offered }, include });
        if (!row) return { row, attributes: new Map<string, Record<string, string>>(), options: [], categories: [] };
        const options = await prisma.productOption.findMany({ where: { productId: row.id }, orderBy: { position: "asc" },
          include: { values: valueInclude } });
        const categoryRows = await prisma.$queryRaw<{ id: string; name: string }[]>(Prisma.sql`SELECT c.id, c.name FROM "ProductCategoryAssignment" a
          JOIN "ProductCategory" c ON c."companyId" = a."companyId" AND c.id = a."categoryId"
          WHERE a."companyId" = ${getCompanyId()}::uuid AND a."productId" = ${row.id}::uuid ORDER BY a.position`);
        const bySavedOrder = await savedVariantOrder([row.id]);
        return { row: { ...row, variants: [...row.variants].sort(bySavedOrder) }, attributes: await loadAttributesOfProducts([row.id], true), options, categories: categoryRows };
      }));
    } catch (cause) {
      return unavailable("find_catalog_product", cause);
    }
    if (!row) return ok(null);
    const parsed = parseRow(row, attributes, options, categories);
    return parsed ? ok(parsed) : invalid("find_catalog_product");
  },
};
