import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import { deleteEmptyStockRows } from "@core/src/features/products/stock-writer";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import type { ChangeVariantStatusError } from "@core/src/features/products/application/change-variant-status";
import type { DeleteVariantError } from "@core/src/features/products/application/delete-variant";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import type { UpdateVariantError, VariantFieldChanges } from "@core/src/features/products/application/update-variant";
import type { ProductId, VariantId, VariantStatus } from "@core/src/features/products/domain/product";
import { isDuplicateSku, isForeignKeyOfStock, isForeignKeyViolation, isMissingRow } from "@core/src/features/products/infrastructure/prisma-errors";
import { transactionFailureStage } from "@core/src/shared/infrastructure/persistence-error";
import { replaceVolumePrices } from "@core/src/features/products/infrastructure/volume-price-writes";
import type { VolumePrice } from "@shared/volume-prices";
import type { VariantDeletionPlan } from "@core/src/features/products/domain/variant-rules";

const decimal = (amount: number) => new Prisma.Decimal(amount.toString());

/**
 * `SELECT … FOR UPDATE` on the product row, so two actions on one product serialize. `false` when it does not exist for this company.
 * Call it inside the editing transaction.
 */
export async function lockProduct(id: ProductId): Promise<Result<boolean, ProductReadError>> {
  try {
    const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM "Product" WHERE "companyId" = ${getCompanyId()}::uuid AND id = ${id}::uuid FOR UPDATE`);
    return ok(rows.length > 0);
  } catch (error) {
    // Timeouts and lock conflicts are not ours to hide: the transaction boundary maps and logs them once.
    if (isTransactionFailure(error)) throw error;
    log.error({ event: "product_variant_action_failed", companyId: getCompanyId(), productId: id, stage: "lock", errorCode: "PERSISTENCE_UNAVAILABLE", err: error }, "product_variant_action_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to lock product" });
  }
}

const isTransactionFailure = (error: unknown) => transactionFailureStage(error) !== undefined;

/** What the adapters need to log a technical failure once. Never names, SKUs or prices. */
export type VariantActionContext = Readonly<{ productId: ProductId; variantId: VariantId; action: string; started: number }>;

/**
 * The write adapters share one failure rule: business constraints become typed errors, timeouts and lock conflicts reach the
 * transaction boundary, and anything else is logged as `product_variant_action_failed` and answered as unavailable.
 */
function failure<E extends { code: string; message: string }>(error: unknown, context: VariantActionContext, translate: (error: unknown) => E | undefined): Result<never, E | Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>> {
  const translated = translate(error);
  if (translated) return err(translated);
  if (isTransactionFailure(error)) throw error;
  log.error({ event: "product_variant_action_failed", companyId: getCompanyId(), productId: context.productId, variantId: context.variantId, action: context.action,
    stage: "write", errorCode: "PERSISTENCE_UNAVAILABLE", durationMs: Math.round(performance.now() - context.started), err: error }, "product_variant_action_failed");
  return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save variant" });
}

export async function updateVariantFields(variantId: VariantId, changes: VariantFieldChanges, context: VariantActionContext): Promise<Result<void, UpdateVariantError>> {
  try {
    await prisma.productVariant.update({ where: { id: variantId }, data: {
      ...(changes.sku === undefined ? {} : { sku: changes.sku }),
      ...(changes.salePrice === undefined ? {} : { salePrice: decimal(changes.salePrice.amount) }),
      ...(changes.purchasePrice === undefined ? {} : { purchasePrice: changes.purchasePrice === null ? null : decimal(changes.purchasePrice.amount) }),
    } });
    return ok(undefined);
  } catch (error) {
    return failure<UpdateVariantError>(error, context, (cause) => isDuplicateSku(cause) ? { code: "DUPLICATE_SKU", message: "SKU is already used" }
      : isMissingRow(cause) ? { code: "VARIANT_NOT_FOUND", message: "Variant does not exist" } : undefined);
  }
}

/** The same one statement `saveProduct` uses, for the variants of one product; runs in the variant action's transaction. */
export async function replaceVariantVolumePrices(productId: ProductId, replace: ReadonlyMap<VariantId, readonly VolumePrice[]>, context: VariantActionContext): Promise<Result<void, ProductReadError>> {
  try {
    await replaceVolumePrices(productId, replace);
    return ok(undefined);
  } catch (error) {
    return failure<ProductReadError>(error, context, () => undefined);
  }
}

export async function setVariantStatus(variantId: VariantId, status: VariantStatus, context: VariantActionContext): Promise<Result<void, ChangeVariantStatusError>> {
  try {
    await prisma.productVariant.update({ where: { id: variantId }, data: { status } });
    return ok(undefined);
  } catch (error) {
    return failure<ChangeVariantStatusError>(error, context, (cause) => isMissingRow(cause) ? { code: "VARIANT_NOT_FOUND", message: "Variant does not exist" } : undefined);
  }
}

const bumpStructure = (productId: ProductId, updatedAt: Date) =>
  prisma.product.update({ where: { id: productId }, data: { structureVersion: { increment: 1 }, updatedAt } });

/** Stock and variant first (the links cascade), then the emptied values and options, then the structure version. A foreign key from an order answers `VARIANT_HAS_ORDERS`. */
export async function applyVariantDeletion(productId: ProductId, plan: VariantDeletionPlan, updatedAt: Date, context: VariantActionContext): Promise<Result<void, DeleteVariantError>> {
  try {
    const emptied = await deleteEmptyStockRows([plan.variantId]);
    if (!emptied.success) return emptied;
    if (!emptied.data) return err({ code: "VARIANT_HAS_STOCK", message: "Variant has stock" });
    await prisma.productVariant.deleteMany({ where: { id: plan.variantId } });
    if (plan.deleteValueIds.length) await prisma.productOptionValue.deleteMany({ where: { id: { in: [...plan.deleteValueIds] } } });
    if (plan.deleteOptionIds.length) await prisma.productOption.deleteMany({ where: { id: { in: [...plan.deleteOptionIds] } } });
    await bumpStructure(productId, updatedAt);
    return ok(undefined);
  } catch (error) {
    return failure<DeleteVariantError>(error, context, (cause) =>
      isForeignKeyOfStock(cause) ? { code: "VARIANT_HAS_STOCK", message: "Variant has stock" }
        : isForeignKeyViolation(cause) ? { code: "VARIANT_HAS_ORDERS", message: "Variant has orders" } : undefined);
  }
}
