import type { CompanyId, UserId } from "@shared/identity";
import { err, ok } from "@shared/functional";
import { afterTransactionCommit, getCompanyId, joinActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { changeVariantStatus } from "@core/src/features/products/application/change-variant-status";
import { editVariantForAssistant, type AssistantVariantEdit, type EditVariantForAssistantDependencies } from "@core/src/features/products/application/edit-variant-for-assistant";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import { setVariantStock } from "@core/src/features/products/application/set-variant-stock";
import { updateVariant } from "@core/src/features/products/application/update-variant";
import type { VariantActionDependencies } from "@core/src/features/products/application/variant-action";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { findSkuOwner } from "@core/src/features/products/infrastructure/product-search-repository";
import { findSkuOwners, productRepositoryIn } from "@core/src/features/products/infrastructure/repository";
import type { AssistantStock } from "@core/src/features/products/product-assistant-edit";
import { setVariantStockDependencies } from "@core/src/features/products/stock-writer";
import { lockProduct, replaceVariantVolumePrices, setVariantStatus, updateVariantFields, type VariantActionContext } from "@core/src/features/products/infrastructure/variant-repository";

type Ids = Readonly<{ productId: ProductId; variantId: VariantId }>;

const access = (userId: UserId) => ({ companyId: getCompanyId() as CompanyId, userId });
const context = (ids: Ids, action: "update" | "change_status", started: number): VariantActionContext => ({ ...ids, action, started });

/** The form's variant transaction, joined to the caller's: the action opens none, and its completion is logged after the outer commit. */
function base<Done extends object>(ids: Ids, action: "update" | "change_status", started: number, stock: AssistantStock, announce: (done: Done, companyId: string, durationMs: number) => void): VariantActionDependencies<Done> {
  const companyId = getCompanyId();
  return {
    transaction: (id, work) => joinActiveTransaction(id, work),
    lockProduct,
    loadProduct: (id) => productRepositoryIn([stock.warehouseId]).get(id),
    clock: () => new Date(),
    observe: {
      completed: (done) => afterTransactionCommit(() => announce(done, companyId, Math.round(performance.now() - started))),
      rejected: (event) => log.info({ event: "product_variant_action_rejected", companyId, productId: event.productId, variantId: event.variantId, action: event.action,
        errorCode: event.errorCode, reasons: event.reasons, durationMs: Math.round(performance.now() - started) }, "product_variant_action_rejected"),
    },
  };
}

function dependencies(userId: UserId, stock: AssistantStock): EditVariantForAssistantDependencies {
  return {
    lockProduct,
    loadProduct: (id) => productRepositoryIn(stock.scope).get(id),
    findSkuProduct: async (sku) => {
      const owner = await findSkuOwner(sku);
      if (!owner.success) return err<ProductReadError>({ code: owner.error.code === "INVALID_STORED_DATA" ? "INVALID_STORED_DATA" : "PERSISTENCE_UNAVAILABLE", message: owner.error.message });
      return ok(owner.data?.productId ?? null);
    },
    updateVariant: (input) => {
      const started = performance.now();
      const ids = { productId: input.productId, variantId: input.variantId };
      return updateVariant({ ...input, warehouseId: stock.warehouseId }, access(userId), {
        ...base(ids, "update", started, stock, (done, companyId, durationMs) => log.info({ event: "product_variant_updated", companyId, ...ids, fields: done.fields, durationMs }, "product_variant_updated")),
        findSkuOwners,
        setVariantStock: (counts) => setVariantStock(counts, access(userId), setVariantStockDependencies),
        updateVariantFields: (variantId, changes) => updateVariantFields(variantId, changes, context(ids, "update", started)),
        replaceVolumePrices: (replace) => replaceVariantVolumePrices(ids.productId, replace, context(ids, "update", started)),
      });
    },
    changeVariantStatus: (input) => {
      const started = performance.now();
      const ids = { productId: input.productId, variantId: input.variantId };
      return changeVariantStatus(input, access(userId), {
        ...base(ids, "change_status", started, stock, (done, companyId, durationMs) => log.info({ event: "product_variant_status_changed", companyId, ...ids,
          status: done.status, activeVariantCount: done.activeVariantCount, durationMs }, "product_variant_status_changed")),
        setVariantStatus: (variantId, status) => setVariantStatus(variantId, status, context(ids, "change_status", started)),
      });
    },
  };
}

/** The variant edit an assistant needs. It runs inside the caller's transaction (it opens none): the caller wraps it. */
export const productAssistantVariant = {
  edit: (input: AssistantVariantEdit, userId: UserId, stock: AssistantStock) => editVariantForAssistant(input, dependencies(userId, stock)),
};
