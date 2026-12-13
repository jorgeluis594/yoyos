import type { ImageId, Product } from "@core/src/features/products/domain/product";
import type { SaveRequest, SaveVariantInput } from "@core/src/features/products/domain/product-structure";

/** A photo of the patch: one the product already has, or an image the caller just stored. */
export type PatchPhotoEntry = Readonly<{ kind: "existing" | "new"; imageId: ImageId }>;
export type ProductPatch = Readonly<{
  name?: string;
  /** `null` clears it. */
  description?: string | null;
  /** Sale price of every active variant, in integer cents of the product's currency. */
  priceCents?: number;
  hidden?: boolean;
  /** `append` adds what the product does not have after its photos; `replace` is the whole new ordered list. */
  photos?: Readonly<{ mode: "append" | "replace"; entries: readonly PatchPhotoEntry[] }>;
}>;

const toUnits = (cents: number) => cents / 100;

function photosOf(current: Product, photos: NonNullable<ProductPatch["photos"]>): readonly ImageId[] {
  const listed = photos.entries.map((entry) => entry.imageId);
  if (photos.mode === "replace") return listed;
  const have = new Set<ImageId>(current.photoIds);
  return [...current.photoIds, ...listed.filter((id, index) => !have.has(id) && listed.indexOf(id) === index)];
}

/**
 * The form's save request for a partial change: the stored structure copied as is (options, every variant with its id, SKU and prices),
 * with the sent fields applied. Stock and volume prices are never sent, so both stay untouched (a stock sold meanwhile is not overwritten);
 * no variant is added or deleted. `structureVersion` is the locked one, so the save cannot find the product changed. Categories are not part of it.
 */
export function planProductPatch(current: Product, patch: ProductPatch): SaveRequest {
  const variants = current.variants.map((variant): SaveVariantInput => ({
    id: variant.id,
    sku: variant.sku ?? null,
    salePrice: patch.priceCents !== undefined && variant.status === "active" ? toUnits(patch.priceCents) : variant.salePrice.amount,
    purchasePrice: variant.purchasePrice?.amount ?? null,
  }));
  return {
    structureVersion: current.structureVersion,
    name: patch.name ?? current.name,
    description: patch.description !== undefined ? patch.description : current.description ?? null,
    ...patch.photos ? { photoIds: photosOf(current, patch.photos) } : {},
    ...patch.hidden !== undefined ? { hidden: patch.hidden } : {},
    options: current.options.map((option) => ({ id: option.id, name: option.name, values: option.values.map((value) => ({ id: value.id, name: value.name })) })),
    variants,
    newVariants: [],
    deletedVariantIds: [],
  };
}
