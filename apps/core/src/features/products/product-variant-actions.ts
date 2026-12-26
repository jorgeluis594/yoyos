import type { CompanyId, UserId } from "@shared/identity";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { afterTransactionCommit, getCompanyId, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { findOrderedVariantIds } from "@core/src/features/products/infrastructure/ordered-variants";
import { changeVariantStatus, type ChangeVariantStatusInput } from "@core/src/features/products/application/change-variant-status";
import { deleteVariant, type DeleteVariantInput } from "@core/src/features/products/application/delete-variant";
import { setVariantStock } from "@core/src/features/products/application/set-variant-stock";
import { setVariantStockDependencies } from "@core/src/features/products/stock-writer";
import { updateVariant, type UpdateVariantInput } from "@core/src/features/products/application/update-variant";
import type { VariantActionDependencies, VariantActionName } from "@core/src/features/products/application/variant-action";
import { findSkuOwners, productRepositoryIn } from "@core/src/features/products/infrastructure/repository";
import type { StockScope } from "@core/src/features/products/domain/warehouse";
import { transactionFailureStage } from "@core/src/shared/infrastructure/persistence-error";
import { applyVariantDeletion, lockProduct, replaceVariantVolumePrices, setVariantStatus, updateVariantFields, type VariantActionContext } from "@core/src/features/products/infrastructure/variant-repository";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { productEditing, productWriteTransactionOptions } from "@core/src/features/products/product-editing";

const writeOptions = productWriteTransactionOptions(process.env);

type Ids = Readonly<{ productId: ProductId; variantId: VariantId }>;

/**
 * The editing transaction of a per-variant action. A Prisma timeout or a lock conflict is the only thing it turns into a result:
 * `PERSISTENCE_UNAVAILABLE`, logged once as `product_variant_action_failed`. Anything else is not ours to hide.
 */
async function variantTransaction<T, E extends { code: string; message: string }>(companyId: string, work: () => Promise<Result<T, E>>, ids: Ids, action: VariantActionName, started: number) {
  try {
    return await withTenantIsolation(companyId, () => withinTransaction(work, writeOptions));
  } catch (error) {
    const stage = transactionFailureStage(error);
    if (!stage) throw error;
    log.error({ event: "product_variant_action_failed", companyId, ...ids, action, stage, errorCode: "PERSISTENCE_UNAVAILABLE",
      durationMs: Math.round(performance.now() - started), err: error }, "product_variant_action_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save variant" });
  }
}

function base<Done extends object>(ids: Ids, action: VariantActionName, started: number, scope: StockScope, announce: (done: Done, companyId: string, durationMs: number) => void): VariantActionDependencies<Done> {
  const companyId = getCompanyId();
  return {
    transaction: (id, work) => variantTransaction(id, work, ids, action, started),
    lockProduct,
    loadProduct: (id) => productRepositoryIn(scope).get(id),
    clock: () => new Date(),
    observe: {
      completed: (done) => afterTransactionCommit(() => announce(done, companyId, Math.round(performance.now() - started))),
      rejected: (event) => log.info({ event: "product_variant_action_rejected", companyId, productId: event.productId, variantId: event.variantId, action: event.action,
        errorCode: event.errorCode, reasons: event.reasons, durationMs: Math.round(performance.now() - started) }, "product_variant_action_rejected"),
    },
  };
}

const access = (userId: UserId) => ({ companyId: getCompanyId() as CompanyId, userId });
const context = (ids: Ids, action: VariantActionName, started: number): VariantActionContext => ({ ...ids, action, started });

/** Every action answers with the product read again, so `hasOrders` and the order of options and variants are never stale. */
export async function withDetail(written: Result<ProductId, { code: string; message: string }>, scope: StockScope) {
  if (!written.success) return written;
  const detail = await productEditing.get(written.data, scope);
  // The write is already committed: the caller gets an error for a change that happened, so say so in the log.
  if (!detail.success) {
    log.error({ event: "product_variant_action_reload_failed", companyId: getCompanyId(), productId: written.data, errorCode: detail.error.code, err: detail.error }, "product_variant_action_reload_failed");
    return detail;
  }
  if (!detail.data) {
    log.error({ event: "product_variant_action_reload_failed", companyId: getCompanyId(), productId: written.data, errorCode: "PRODUCT_NOT_FOUND" }, "product_variant_action_reload_failed");
    return err({ code: "PRODUCT_NOT_FOUND" as const, message: "Product does not exist" });
  }
  return ok(detail.data);
}

/** Per-variant actions of the current tenant (§5.3 to §5.6). The routes call them; each answers the refreshed product detail, its stock over `scope`. */
export const productVariantActions = {
  update: (input: UpdateVariantInput, userId: UserId, scope: StockScope) => {
    const started = performance.now();
    const ids = { productId: input.productId, variantId: input.variantId };
    return updateVariant(input, access(userId), {
      ...base(ids, "update", started, input.warehouseId ? [input.warehouseId] : scope, (done, companyId, durationMs) => log.info({ event: "product_variant_updated", companyId, ...ids, fields: done.fields, durationMs }, "product_variant_updated")),
      findSkuOwners,
      setVariantStock: (stock) => setVariantStock(stock, access(userId), setVariantStockDependencies),
      updateVariantFields: (variantId, changes) => updateVariantFields(variantId, changes, context(ids, "update", started)),
      replaceVolumePrices: (replace) => replaceVariantVolumePrices(ids.productId, replace, context(ids, "update", started)),
    }).then((written) => withDetail(written, scope));
  },
  changeStatus: (input: ChangeVariantStatusInput, userId: UserId, scope: StockScope) => {
    const started = performance.now();
    const ids = { productId: input.productId, variantId: input.variantId };
    return changeVariantStatus(input, access(userId), {
      ...base(ids, "change_status", started, scope, (done, companyId, durationMs) => log.info({ event: "product_variant_status_changed", companyId, ...ids,
        status: done.status, activeVariantCount: done.activeVariantCount, durationMs }, "product_variant_status_changed")),
      setVariantStatus: (variantId, status) => setVariantStatus(variantId, status, context(ids, "change_status", started)),
    }).then((written) => withDetail(written, scope));
  },
  delete: (input: DeleteVariantInput, userId: UserId, scope: StockScope) => {
    const started = performance.now();
    const ids = { productId: input.productId, variantId: input.variantId };
    return deleteVariant(input, access(userId), {
      ...base(ids, "delete", started, scope, (done, companyId, durationMs) => log.info({ event: "product_variant_deleted", companyId, ...ids,
        removedValues: done.removedValues, removedOptions: done.removedOptions, durationMs }, "product_variant_deleted")),
      findOrderedVariantIds,
      applyVariantDeletion: (productId, plan, updatedAt) => applyVariantDeletion(productId, plan, updatedAt, context(ids, "delete", started)),
    }).then((written) => withDetail(written, scope));
  },
};
