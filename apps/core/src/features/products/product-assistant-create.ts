import { randomUUID } from "node:crypto";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { afterTransactionCommit, getCompanyId, joinActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import type { ProductId } from "@core/src/features/products/domain/product";
import { createProduct, type CreateDependencies } from "@core/src/features/products/application/create";
import { createForAssistant, precheckCreateForAssistant, type AssistantCreateDependencies, type AssistantCreateInput, type AssistantCreateRequest } from "@core/src/features/products/application/create-for-assistant";
import { publishProductPhotosAdded } from "@core/src/features/products/composition";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import { productCreateDependencies } from "@core/src/features/products/product-editing";
import { findSkuOwners, productRepository } from "@core/src/features/products/infrastructure/repository";
import { readAssistantCategories } from "@core/src/features/products/infrastructure/assistant-categories";
import { findRecentTwin, type TwinRequest } from "@core/src/features/products/infrastructure/recent-products";

const listCategories: AssistantCreateDependencies["listCategories"] = async () => {
  const read = await readAssistantCategories();
  if (read.success) return ok(read.data.map((category) => ({ id: category.id as string, name: category.name, normalizedName: category.normalizedName })));
  const { code, message } = read.error;
  return err<ProductReadError>({ code: code === "INVALID_STORED_DATA" ? code : "PERSISTENCE_UNAVAILABLE", message });
};

/** The photo event goes out when the outer transaction commits, never inside it. */
const publishAfterCommit = (id: ProductId) => {
  afterTransactionCommit(() => void publishProductPhotosAdded(id));
  return Promise.resolve(ok(undefined));
};

function dependencies(): AssistantCreateDependencies {
  const companyId = getCompanyId();
  const form: CreateDependencies = { ...productCreateDependencies(companyId), transaction: (id, work) => joinActiveTransaction(id, work), publishProductPhotosAdded: publishAfterCommit };
  return {
    listCategories, findSkuOwners, newId: randomUUID, readProduct: (id) => productRepository.get(id),
    createProduct: (input) => createProduct(input, { companyId: companyId as CompanyId }, form),
  };
}

/** The create operations an assistant needs. `create` runs inside the caller's transaction (it opens none): the caller wraps it. */
export const productAssistantCreate = {
  create: (input: AssistantCreateInput) => createForAssistant(input, dependencies()),
  precheck: (request: AssistantCreateRequest) => precheckCreateForAssistant(request, dependencies()),
  findRecentTwin: (request: TwinRequest, since: Date) => findRecentTwin(request, since),
};
