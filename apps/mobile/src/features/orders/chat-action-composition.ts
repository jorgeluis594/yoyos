// The pieces of «add one product» that the action of a chat shares with the order detail.
import { orders } from "@mobile/features/orders/composition";

export const searchPickerCatalog = orders.searchPickerCatalog;
export { ProductSearchSheet } from "@mobile/features/orders/presentation/product-search-sheet";
export { VariantChoice } from "@mobile/features/orders/presentation/variant-choice";
export { promotedProduct } from "@mobile/features/orders/presentation/product-results";
export { ProductTile, productInitials } from "@mobile/features/orders/presentation/product-tile";
export { DiscountPrice } from "@mobile/features/orders/presentation/discount-price";
export { attributeNames, chooseValues, initialValues, variantPrice, variantLabel } from "@mobile/features/orders/domain/variant-choice";
export type { PickerProduct } from "@mobile/features/orders/domain/variant-choice";
