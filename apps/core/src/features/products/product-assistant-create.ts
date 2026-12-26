import { randomUUID } from "node:crypto";
import type { CompanyId, UserId } from "@shared/identity";
import { getCompanyId, joinActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { createProduct, type CreateDependencies } from "@core/src/features/products/application/create";
import { createForAssistant, precheckCreateForAssistant, type AssistantCreateDependencies, type AssistantCreateInput, type AssistantCreateRequest } from "@core/src/features/products/application/create-for-assistant";
import { listStoreCategories, productCreateDependencies, publishAppearanceAfterCommit, publishPhotosAfterCommit } from "@core/src/features/products/product-editing";
import { findSkuOwners, productRepositoryIn } from "@core/src/features/products/infrastructure/repository";
import type { AssistantStock } from "@core/src/features/products/product-assistant-edit";
import { findRecentTwin, type TwinRequest } from "@core/src/features/products/infrastructure/recent-products";

function dependencies(userId: UserId, stock: AssistantStock): AssistantCreateDependencies {
  const companyId = getCompanyId();
  const form: CreateDependencies = { ...productCreateDependencies(companyId), transaction: (id, work) => joinActiveTransaction(id, work), publishProductPhotosAdded: publishPhotosAfterCommit, publishProductAppearanceChanged: publishAppearanceAfterCommit };
  return {
    listCategories: listStoreCategories, findSkuOwners, newId: randomUUID, readProduct: (id) => productRepositoryIn(stock.scope).get(id),
    createProduct: (input) => createProduct({ ...input, warehouseId: stock.warehouseId }, { companyId: companyId as CompanyId, userId }, form),
  };
}

/** The create operations an assistant needs. `create` runs inside the caller's transaction (it opens none): the caller wraps it. */
export const productAssistantCreate = {
  create: (input: AssistantCreateInput, userId: UserId, stock: AssistantStock) => createForAssistant(input, dependencies(userId, stock)),
  precheck: (request: AssistantCreateRequest) => precheckCreateForAssistant(request, { listCategories: listStoreCategories, findSkuOwners, newId: randomUUID }),
  findRecentTwin: (request: TwinRequest, since: Date) => findRecentTwin(request, since),
};
