import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { z } from "zod";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, withinReadSnapshot } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { OrderId } from "@core/src/features/orders";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { stockMovementKinds, type StockMovementId } from "@core/src/features/products/domain/stock-movement";
import type { ListStockMovementsError, MovementCriteria, MovementVariant, StoredMovementRow } from "@core/src/features/products/application/list-stock-movements";
import type { StockScope, WarehouseId } from "@core/src/features/products/domain/warehouse";
import { loadAttributesOfVariants } from "@core/src/features/products/infrastructure/variant-combinations";

const safeBig = z.bigint().refine((value) => value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)).transform(Number);
const variantColumns = { variantId: z.uuid(), productId: z.uuid(), productName: z.string(), variantStatus: z.string(), productHidden: z.boolean() };
const pageRowSchema = z.strictObject({
  id: z.uuid(), createdAt: z.date(), kind: z.enum(stockMovementKinds), quantity: safeBig, resultingStock: safeBig.refine((value) => value >= 0),
  orderId: z.uuid().nullable(), userId: z.string().nullable(), note: z.string().nullable(), warehouseId: z.uuid(), ...variantColumns,
});
const variantRowSchema = z.strictObject({ id: z.uuid(), productId: z.uuid(), productName: z.string(), variantStatus: z.string(), productHidden: z.boolean() });

type Variant = Omit<MovementVariant, "optionValues">;
const withOptions = (variant: Variant, attributes: Awaited<ReturnType<typeof loadAttributesOfVariants>>): MovementVariant =>
  ({ ...variant, optionValues: Object.values(attributes.get(variant.id) ?? {}) });

/**
 * One page of the company's movements, newest first, with the total of the filter and the filtered variant, in one read snapshot and a fixed number of queries:
 * the page joined to its variant, product and adjustment note; the total; the filtered variant; and one attribute read for every variant shown.
 */
export async function readMovementPage(scope: StockScope, criteria: MovementCriteria, companyId: CompanyId): Promise<Result<Readonly<{ rows: readonly StoredMovementRow[]; total: number; variant: MovementVariant | null }>, ListStockMovementsError>> {
  try {
    const where = Prisma.sql`m."companyId" = ${companyId}::uuid AND m."warehouseId" = ANY(${[...scope]}::uuid[])
      ${criteria.variantId ? Prisma.sql`AND m."variantId" = ${criteria.variantId}::uuid` : Prisma.empty}
      ${criteria.kind ? Prisma.sql`AND m.kind = ${criteria.kind}` : Prisma.empty}`;
    const read = await withinReadSnapshot(async () => {
      const pageRaw = await prisma.$queryRaw<unknown[]>(Prisma.sql`SELECT m.id, m."createdAt", m.kind, m.quantity, m."resultingStock", m."orderId", m."userId", m."warehouseId", a.note,
          pv.id AS "variantId", p.id AS "productId", p.name AS "productName", pv.status AS "variantStatus", p.hidden AS "productHidden"
        FROM "StockMovement" m
        JOIN "ProductVariant" pv ON pv."companyId" = m."companyId" AND pv.id = m."variantId"
        JOIN "Product" p ON p."companyId" = pv."companyId" AND p.id = pv."productId"
        LEFT JOIN "StockAdjustment" a ON a."companyId" = m."companyId" AND a.id = m."adjustmentId"
        WHERE ${where} ORDER BY m."position" DESC LIMIT ${criteria.pageSize} OFFSET ${(criteria.page - 1) * criteria.pageSize}`);
      const totalRaw = await prisma.$queryRaw<{ total: bigint }[]>(Prisma.sql`SELECT count(*) AS total FROM "StockMovement" m WHERE ${where}`);
      const variantRaw = criteria.variantId ? await prisma.$queryRaw<unknown[]>(Prisma.sql`SELECT pv.id, p.id AS "productId", p.name AS "productName", pv.status AS "variantStatus", p.hidden AS "productHidden"
        FROM "ProductVariant" pv JOIN "Product" p ON p."companyId" = pv."companyId" AND p.id = pv."productId"
        WHERE pv."companyId" = ${companyId}::uuid AND pv.id = ${criteria.variantId}::uuid`) : [];
      const shown = [...new Set([...pageRaw.map((row) => (row as { variantId: string }).variantId), ...criteria.variantId ? [criteria.variantId] : []])];
      return { pageRaw, totalRaw, variantRaw, attributes: await loadAttributesOfVariants(shown) };
    });
    const parsed = z.array(pageRowSchema).parse(read.pageRaw);
    const filtered = z.array(variantRowSchema).parse(read.variantRaw)[0];
    const toVariant = (row: Readonly<{ id: string; productId: string; productName: string; variantStatus: string; productHidden: boolean }>) =>
      withOptions({ id: row.id as VariantId, productId: row.productId as ProductId, productName: row.productName, status: row.variantStatus, productHidden: row.productHidden }, read.attributes);
    return ok({
      rows: parsed.map((row): StoredMovementRow => ({ id: row.id as StockMovementId, createdAt: row.createdAt, kind: row.kind, variant: toVariant({ ...row, id: row.variantId }),
        quantity: row.quantity, resultingStock: row.resultingStock, orderId: row.orderId as OrderId | null, userId: row.userId as UserId | null, note: row.note,
        warehouseId: row.warehouseId as WarehouseId })),
      total: Number(read.totalRaw[0]!.total),
      variant: filtered ? toVariant(filtered) : null,
    });
  } catch (cause) {
    const invalid = cause instanceof z.ZodError;
    if (!invalid && !isPersistenceFailure(cause)) throw cause;
    const errorCode = invalid ? "INVALID_STORED_DATA" : "PERSISTENCE_UNAVAILABLE";
    log.error({ event: "stock_movements_read_failed", companyId: getCompanyId(), stage: "movements", errorCode, err: cause }, "stock_movements_read_failed");
    return err({ code: errorCode, message: "Unable to read stock movements" });
  }
}
