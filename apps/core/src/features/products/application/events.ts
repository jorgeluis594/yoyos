import type { CompanyId } from "@shared/identity";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

export type ProductPhotosAdded = Readonly<{ companyId: CompanyId; productId: ProductId }>;

/** The product's name or ordered photos changed (always on create); what tagging reads of a product. */
export type ProductAppearanceChanged = Readonly<{ companyId: CompanyId; productId: ProductId }>;

/** Stock went up in this warehouse for these variants (at least one); published inside the transaction that increased it. */
export type ProductStockIncreased = Readonly<{ companyId: CompanyId; warehouseId: WarehouseId; variantIds: readonly [VariantId, ...VariantId[]] }>;

declare module "@core/src/shared/events/application/app-events" {
  interface AppEvents { product_photos_added: ProductPhotosAdded; product_appearance_changed: ProductAppearanceChanged }
}
