import { randomUUID } from "node:crypto";
import type { CompanyId } from "@shared/identity";
import { getCompanyId, joinActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { createProduct, type CreateDependencies } from "@core/src/features/products/application/create";
import { createForAssistant, precheckCreateForAssistant, type AssistantCreateDependencies, type AssistantCreateInput, type AssistantCreateRequest } from "@core/src/features/products/application/create-for-assistant";
import { listStoreCategories, productCreateDependencies, publishAppearanceAfterCommit, publishPhotosAfterCommit } from "@core/src/features/products/product-editing";
import { findSkuOwners, productRepository } from "@core/src/features/products/infrastructure/repository";
import { findRecentTwin, type TwinRequest } from "@core/src/features/products/infrastructure/recent-products";

function dependencies(): AssistantCreateDependencies {
  const companyId = getCompanyId();
  const form: CreateDependencies = { ...productCreateDependencies(companyId), transaction: (id, work) => joinActiveTransaction(id, work), publishProductPhotosAdded: publishPhotosAfterCommit, publishProductAppearanceChanged: publishAppearanceAfterCommit };
  return {
    listCategories: listStoreCategories, findSkuOwners, newId: randomUUID, readProduct: (id) => productRepository.get(id),
    createProduct: (input) => createProduct(input, { companyId: companyId as CompanyId }, form),
  };
}

/** The create operations an assistant needs. `create` runs inside the caller's transaction (it opens none): the caller wraps it. */
export const productAssistantCreate = {
  create: (input: AssistantCreateInput) => createForAssistant(input, dependencies()),
  precheck: (request: AssistantCreateRequest) => precheckCreateForAssistant(request, dependencies()),
  findRecentTwin: (request: TwinRequest, since: Date) => findRecentTwin(request, since),
};
