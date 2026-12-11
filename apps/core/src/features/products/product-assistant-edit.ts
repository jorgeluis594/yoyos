import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { afterTransactionCommit, getCompanyId, joinActiveTransaction, withinReadSnapshot } from "@core/src/shared/infrastructure/persistance";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { editProductForAssistant, precheckEditForAssistant, readProductForWrite, type AssistantEditDependencies, type AssistantEditPrecheckDependencies, type AssistantEditRequest, type ReadProductForWriteDependencies } from "@core/src/features/products/application/edit-product-for-assistant";
import { saveProduct, type SaveProductDependencies } from "@core/src/features/products/application/save-product";
import { publishProductPhotosAdded } from "@core/src/features/products/composition";
import { productSaveDependencies } from "@core/src/features/products/product-editing";
import { lockProduct, productExists, productRepository } from "@core/src/features/products/infrastructure/repository";
import { readAssistantCategories } from "@core/src/features/products/infrastructure/assistant-categories";
import { readProductCategories } from "@core/src/features/products/infrastructure/product-category-assignments";
import { readWritePhotos } from "@core/src/features/products/infrastructure/write-photos";
import type { ProductReadError } from "@core/src/features/products/application/repository";

const listCategories: AssistantEditDependencies["listCategories"] = async () => {
  const read = await readAssistantCategories();
  if (read.success) return ok(read.data.map((category) => ({ id: category.id as string, name: category.name as string, normalizedName: category.normalizedName as string })));
  const { code, message } = read.error;
  return err<ProductReadError>({ code: code === "INVALID_STORED_DATA" ? code : "PERSISTENCE_UNAVAILABLE", message });
};

const categoryNames = async (id: ProductId) => {
  const read = await readProductCategories(id);
  return read.success ? ok(read.data.map((category) => category.name as string)) : read;
};

/** The photo event goes out when the outer transaction commits, never inside it. */
const publishAfterCommit = (id: ProductId) => {
  afterTransactionCommit(() => void publishProductPhotosAdded(id));
  return Promise.resolve(ok(undefined));
};

/**
 * The answer needs the product and its categories, not the form's order flags or photo URLs: the reload reads only those, so building a photo address
 * can never undo a write that was applied (the answer builds the addresses and degrades a photo it cannot address to «no se pudo obtener»).
 */
const reload: SaveProductDependencies["reload"] = async (id) => {
  const product = await productRepository.get(id);
  if (!product.success) return product;
  if (!product.data) return ok(null);
  const categories = await readProductCategories(id);
  if (!categories.success) return categories;
  return ok({ product: product.data, orderedVariantIds: new Set<VariantId>(), categories: categories.data, photos: [] });
};

/** The edit wiring, exported so integration tests can replace single dependencies. The form's save joins the caller's transaction and opens none. */
export function productAssistantEditDependencies(productId: ProductId): AssistantEditDependencies {
  const companyId = getCompanyId();
  const form: SaveProductDependencies = { ...productSaveDependencies(companyId, productId), transaction: (id, work) => joinActiveTransaction(id, work), reload, publishProductPhotosAdded: publishAfterCommit };
  return {
    lockProduct, listCategories, readProductCategories: categoryNames,
    saveProduct: (input) => saveProduct(input, { companyId: companyId as CompanyId }, form),
  };
}

const precheckDependencies: AssistantEditPrecheckDependencies = { loadProduct: (id) => productRepository.get(id), listCategories };
const readDependencies: ReadProductForWriteDependencies = { productExists, readPhotos: readWritePhotos, readProductCategories: categoryNames, snapshot: withinReadSnapshot };

/** The edit operations an assistant needs. `edit` runs inside the caller's transaction (it opens none): the caller wraps it and takes the audit in the same one. */
export const productAssistantEdit = {
  edit: (request: AssistantEditRequest) => editProductForAssistant(request, productAssistantEditDependencies(request.productId)),
  precheck: (request: AssistantEditRequest) => precheckEditForAssistant(request, precheckDependencies),
  readForWrite: (productId: ProductId) => readProductForWrite(productId, readDependencies),
};
