/**
 * The product operations bound to the main branch's warehouse, as every caller in the app binds them until a warehouse can be chosen.
 * Call them inside withTenantIsolation of a company with its main places.
 */
import { withMainStock, type MainStock } from "@core/src/features/branches/composition";
import { productAssistantCreate as assistantCreate } from "@core/src/features/products/product-assistant-create";
import { productAssistantVariant as assistantVariant } from "@core/src/features/products/product-assistant-variant";
import { productVariantActions as variantActions } from "@core/src/features/products/product-variant-actions";
import { products } from "@core/src/features/products/composition";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { catalogProductRepositoryIn } from "@core/src/features/products/infrastructure/catalog-products-repository";
import * as orderStock from "@core/src/features/products/infrastructure/order-stock";
import { productRepositoryIn } from "@core/src/features/products/infrastructure/repository";
import { productEditing as editing } from "@core/src/features/products/product-editing";
import * as stockWriter from "@core/src/features/products/stock-writer";
import { ok } from "@shared/functional";

type Rest<F> = F extends (first: never, ...rest: infer R) => unknown ? R : never;
type Body<F> = F extends (input: infer I, ...rest: never[]) => unknown ? Omit<I, "warehouseId"> : never;

export const findSellableVariants = (ids: Rest<typeof orderStock.findSellableVariants>[0]) =>
  withMainStock(({ scope }) => orderStock.findSellableVariants(scope, ids));
export const findSellableVariantStock = (ids: Rest<typeof orderStock.findSellableVariantStock>[0]) =>
  withMainStock(({ scope }) => orderStock.findSellableVariantStock(scope, ids));
export const findOfferedVariants = (ids: Rest<typeof orderStock.findOfferedVariants>[0]) =>
  withMainStock(({ scope }) => orderStock.findOfferedVariants(scope, ids));
export const searchSaleCatalog = (...args: Rest<typeof orderStock.searchSaleCatalog>) =>
  withMainStock(({ scope }) => orderStock.searchSaleCatalog(scope, ...args));
/** The main warehouse's quantities, one entry per variant with a stock row. */
export const findVariantStock = (variantIds: readonly VariantId[]) => withMainStock(async ({ warehouseId }) => {
  const found = await orderStock.findVariantStock([warehouseId], variantIds);
  return found.success ? ok(found.data.get(warehouseId)!) : found;
});

export const lockVariantStock = (variantIds: Rest<typeof stockWriter.lockVariantStock>[0], mode: Rest<typeof stockWriter.lockVariantStock>[1]) =>
  withMainStock(({ warehouseId }) => stockWriter.lockVariantStock(warehouseId, variantIds, mode));
export const applyStockMovements = (...args: Rest<typeof stockWriter.applyStockMovements>) =>
  withMainStock(({ warehouseId }) => stockWriter.applyStockMovements(warehouseId, ...args));

export const productRepository = {
  get: (id: ProductId) => withMainStock(({ scope }) => productRepositoryIn(scope).get(id)),
  list: (input: Parameters<ReturnType<typeof productRepositoryIn>["list"]>[0]) => withMainStock(({ scope }) => productRepositoryIn(scope).list(input)),
};
export const catalogProductRepository = {
  find: (...args: Parameters<ReturnType<typeof catalogProductRepositoryIn>["find"]>) =>
    withMainStock(({ scope }) => catalogProductRepositoryIn(scope).find(...args)),
};

export const productEditing = {
  create: (input: Body<typeof editing.create>, userId: Parameters<typeof editing.create>[1]) =>
    withMainStock(({ warehouseId }) => editing.create({ ...input, warehouseId }, userId)),
  get: (id: ProductId) => withMainStock(({ scope }) => editing.get(id, scope)),
  save: (input: Body<typeof editing.save>, userId: Parameters<typeof editing.save>[1]) =>
    withMainStock(({ warehouseId, scope }) => editing.save({ ...input, warehouseId }, userId, scope)),
};

export const listForCatalog = (criteria: Parameters<typeof products.listForCatalog>[0]) =>
  withMainStock(({ scope }) => products.listForCatalog(criteria, scope));
export const findForCatalog = (id: Parameters<typeof products.findForCatalog>[0], currency: Parameters<typeof products.findForCatalog>[1]) =>
  withMainStock(({ scope }) => products.findForCatalog(id, currency, scope));
export const listCatalogCategories = (input: Parameters<typeof products.listCatalogCategories>[0]) =>
  withMainStock(({ scope }) => products.listCatalogCategories(input, scope));
export const listNewestPerCategory = (criteria: Parameters<typeof products.listNewestPerCategory>[0]) =>
  withMainStock(({ scope }) => products.listNewestPerCategory(criteria, scope));
export const listStockedForAssistant = (input: Parameters<typeof products.listStockedForAssistant>[0]) =>
  withMainStock(({ scope }) => products.listStockedForAssistant(input, scope));

/** For the tests that call an adapter or use case directly and name the warehouse themselves. */
export async function mainStock(): Promise<MainStock> {
  const found = await withMainStock(async (stock) => ok(stock));
  if (!found.success) throw new Error("Unable to read the main warehouse");
  return found.data;
}

export const deductStockBulk = (...args: Rest<typeof stockWriter.deductStockBulk>) =>
  withMainStock(({ warehouseId }) => stockWriter.deductStockBulk(warehouseId, ...args));
export const insertStockRows = (rows: Parameters<typeof stockWriter.insertStockRows>[1], actor: Parameters<typeof stockWriter.insertStockRows>[2]) =>
  withMainStock(({ warehouseId }) => stockWriter.insertStockRows(warehouseId, rows, actor));

export const productAssistantCreate = {
  ...assistantCreate,
  create: (input: Parameters<typeof assistantCreate.create>[0], userId: Parameters<typeof assistantCreate.create>[1]) =>
    withMainStock((stock) => assistantCreate.create(input, userId, stock)),
};
export const productAssistantVariant = {
  edit: (input: Parameters<typeof assistantVariant.edit>[0], userId: Parameters<typeof assistantVariant.edit>[1]) =>
    withMainStock((stock) => assistantVariant.edit(input, userId, stock)),
};
export const productVariantActions = {
  update: (input: Body<typeof variantActions.update>, userId: Parameters<typeof variantActions.update>[1]) =>
    withMainStock(({ warehouseId, scope }) => variantActions.update({ ...input, warehouseId }, userId, scope)),
  changeStatus: (input: Parameters<typeof variantActions.changeStatus>[0], userId: Parameters<typeof variantActions.changeStatus>[1]) =>
    withMainStock(({ scope }) => variantActions.changeStatus(input, userId, scope)),
  delete: (input: Parameters<typeof variantActions.delete>[0], userId: Parameters<typeof variantActions.delete>[1]) =>
    withMainStock(({ scope }) => variantActions.delete(input, userId, scope)),
};
