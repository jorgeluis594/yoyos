import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { getCompanyId, joinActiveTransaction, withinReadSnapshot } from "@core/src/shared/infrastructure/persistance";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { editProductForAssistant, precheckEditForAssistant, readProductForWrite, type AssistantEditDependencies, type AssistantEditPrecheckDependencies, type AssistantEditRequest, type ReadProductForWriteDependencies } from "@core/src/features/products/application/edit-product-for-assistant";
import { saveProduct, type SaveProductDependencies } from "@core/src/features/products/application/save-product";
import { listStoreCategories, productSaveDependencies, publishAppearanceAfterCommit, publishPhotosAfterCommit } from "@core/src/features/products/product-editing";
import { lockProduct, productExists, productRepository } from "@core/src/features/products/infrastructure/repository";
import { readProductCategories } from "@core/src/features/products/infrastructure/product-category-assignments";
import { readWritePhotos } from "@core/src/features/products/infrastructure/write-photos";

const categoryNames = async (id: ProductId) => {
  const read = await readProductCategories(id);
  return read.success ? ok(read.data.map((category) => category.name as string)) : read;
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
export function productAssistantEditDependencies(productId: ProductId, userId: UserId): AssistantEditDependencies {
  const companyId = getCompanyId();
  const form: SaveProductDependencies = { ...productSaveDependencies(companyId, productId), transaction: (id, work) => joinActiveTransaction(id, work), reload, publishProductPhotosAdded: publishPhotosAfterCommit, publishProductAppearanceChanged: publishAppearanceAfterCommit };
  return {
    lockProduct, listCategories: listStoreCategories, readProductCategories: categoryNames,
    saveProduct: (input) => saveProduct(input, { companyId: companyId as CompanyId, userId }, form),
  };
}

const precheckDependencies: AssistantEditPrecheckDependencies = { loadProduct: (id) => productRepository.get(id), listCategories: listStoreCategories };
const readDependencies: ReadProductForWriteDependencies = { productExists, readPhotos: readWritePhotos, readProductCategories: categoryNames, snapshot: withinReadSnapshot };

/** The edit operations an assistant needs. `edit` runs inside the caller's transaction (it opens none): the caller wraps it and takes the audit in the same one. */
export const productAssistantEdit = {
  edit: (request: AssistantEditRequest, userId: UserId) => editProductForAssistant(request, productAssistantEditDependencies(request.productId, userId)),
  precheck: (request: AssistantEditRequest) => precheckEditForAssistant(request, precheckDependencies),
  readForWrite: (productId: ProductId) => readProductForWrite(productId, readDependencies),
};
