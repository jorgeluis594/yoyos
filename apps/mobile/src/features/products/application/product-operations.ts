import { countryCurrencies, type Country } from "@shared/country";
import { buildCreateProductBody, buildSaveProductBody, type EditorDraft } from "@shared/product-variants";
import type { PhotosToSave } from "@shared/product-photos";
import type { Product, ProductId } from "../domain/product";
import { categoriesToSend, type CategoryChip } from "@shared/product-categories";
import { visibilityToSave } from "@shared/product-visibility";
import type { createProductApi } from "../infrastructure/product-api";

type ProductApi = ReturnType<typeof createProductApi>;
/** The draft carries the base values (SKU, prices, stock) of a product without options and every option, variant and mark. */
export type CreateProductCommand = Readonly<{
  id: ProductId;
  country: Country;
  name: string;
  description?: string;
  photos: PhotosToSave;
  hidden: boolean;
  /** In order; a name without id is created (or reused) by core when the product is saved. */
  categories: readonly CategoryChip[];
  draft: EditorDraft;
  /** Where the initial stock enters; absent without branches. */
  warehouseId?: string | undefined;
}>;
export type SaveProductCommand = Readonly<{
  current: Product;
  name: string;
  description: string | null;
  photos: PhotosToSave;
  /** The switch as the form shows it; sent only when it differs from the loaded product. */
  hidden: boolean;
  /** The chips as the form shows them; sent only when they differ from the loaded product's categories. */
  categories: readonly CategoryChip[];
  draft: EditorDraft;
  /** Whose units a sent count replaces; absent without branches. */
  warehouseId?: string | undefined;
}>;

export function createProductOperations(api: ProductApi) {
  return {
    loadProducts: api.list,
    loadProduct: api.get,
    loadCategories: api.listCategories,
    uploadImage: api.uploadImage,
    createProduct: (command: CreateProductCommand) => api.create({
      ...buildCreateProductBody(command.draft, {
        id: command.id, name: command.name, description: command.description ?? null, photos: command.photos,
        currency: countryCurrencies[command.country], hidden: command.hidden, warehouseId: command.warehouseId,
      }),
      ...command.categories.length > 0 ? { categories: command.categories.map((chip) => chip.id === null ? { name: chip.name } : { id: chip.id }) } : {},
    }),
    saveProduct: (command: SaveProductCommand) => {
      const categories = categoriesToSend(command.current.categories, command.categories);
      return api.save(command.current.id, {
        ...buildSaveProductBody(command.draft, {
          structureVersion: command.current.structureVersion, name: command.name, description: command.description,
          photos: command.photos, warehouseId: command.warehouseId, savedPhotoIds: command.current.photos.map((photo) => photo.id), visibility: visibilityToSave(command.current.hidden, command.hidden),
        }),
        ...categories === undefined ? {} : { categories: [...categories] },
      });
    },
  };
}
