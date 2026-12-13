import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ImageId, Product, ProductId, VariantId } from "@core/src/features/products/domain/product";
import { sortVariants } from "@core/src/features/products/domain/product-structure";
import type { AssistantReadError, AssistantSnapshot } from "@core/src/features/products/application/assistant-read";
import type { ProductReadError } from "@core/src/features/products/application/repository";

export type AssistantProductReference = Readonly<{ by: "id"; id: ProductId }> | Readonly<{ by: "sku"; sku: string }>;
export type PhotoSource = Readonly<{ storageKey: string; sourceUrl: string | null }>;
export type FoundProduct = Readonly<{ product: Product; searchedVariantId: VariantId | null; categories: readonly string[]; photoSources: ReadonlyMap<ImageId, PhotoSource> }>; // product.variants in saved order; categories in assignment order
export type FindForAssistantDependencies = Readonly<{
  snapshot: AssistantSnapshot;
  findSkuOwner: (normalizedSku: string) => Promise<Result<Readonly<{ variantId: VariantId; productId: ProductId; categories: readonly string[] }> | null, AssistantReadError>>;
  readProduct: (id: ProductId) => Promise<Result<Readonly<{ product: Product; photoSources: ReadonlyMap<ImageId, PhotoSource> }> | null, ProductReadError>>;
  readCategories: (id: ProductId) => Promise<Result<readonly string[], AssistantReadError>>;   // used by id only; by SKU the owner statement carries them
}>;

/** The SKU the way the unique index stores it, `lower(btrim(sku))`: lower case, surrounding spaces (and only spaces) removed. */
export const normalizeSku = (sku: string) => sku.replace(/^ +| +$/g, "").toLowerCase();

/** Opens one product by identifier or SKU; both lookups answer `null` when nothing matches. */
export async function findForAssistant(reference: AssistantProductReference, deps: FindForAssistantDependencies): Promise<Result<FoundProduct | null, AssistantReadError>> {
  return deps.snapshot(async () => {
    let productId: ProductId;
    let searchedVariantId: VariantId | null = null;
    let ownerCategories: readonly string[] | null = null;
    if (reference.by === "sku") {
      const owner = await deps.findSkuOwner(normalizeSku(reference.sku));
      if (!owner.success) return owner;
      if (!owner.data) return ok(null);
      productId = owner.data.productId;
      searchedVariantId = owner.data.variantId;
      ownerCategories = owner.data.categories;
    } else {
      productId = reference.id;
    }
    const read = await deps.readProduct(productId);
    if (!read.success) return read;
    if (!read.data) return ok(null);
    let categories = ownerCategories;
    if (categories === null) {
      const names = await deps.readCategories(productId);
      if (!names.success) return names;
      categories = names.data;
    }
    return ok({ product: { ...read.data.product, variants: sortVariants(read.data.product) }, searchedVariantId, categories, photoSources: read.data.photoSources });
  });
}
