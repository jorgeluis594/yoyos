import {
  productCategoryListResponseSchema,
  productDetailResponseSchema,
  productIdResponseSchema,
  productListResponseSchema,
  saveProductResponseSchema,
  type ProductCategoryListResponse,
  type ProductDetailResponse,
  type ProductIdResponse,
  type ProductListResponse,
  type SaveProductResponse,
} from "@shared/contracts/products";
import type { Detail } from "@core/src/features/products/application/get";
import type { ListOutput } from "@core/src/features/products/application/list";
import type { ProductId } from "@core/src/features/products/domain/product";

export function toProductListResponse(output: ListOutput): ProductListResponse {
  return productListResponseSchema.parse({
    ...output,
    items: output.items.map((item) => ({
      id: item.id, name: item.name, hidden: item.hidden, variantCount: item.variantCount, activeVariantCount: item.activeVariantCount,
      ...(item.sku === undefined ? {} : { sku: item.sku }),
      minSalePrice: item.minSalePrice, hasDifferentPrices: item.hasDifferentPrices, totalStock: item.totalStock,
      ...(item.image === undefined ? {} : { image: item.image }),
    })),
  });
}

export function toProductDetailResponse(detail: Detail): ProductDetailResponse {
  const { product } = detail;
  return productDetailResponseSchema.parse({
    product: {
      id: product.id, name: product.name,
      description: product.description ?? null,
      hidden: product.hidden,
      photos: detail.photos.map((photo) => ({ id: photo.id, url: photo.url })),
      currency: product.currency, qrCode: product.qrCode,
      createdAt: product.createdAt.toISOString(), updatedAt: product.updatedAt.toISOString(),
      structureVersion: product.structureVersion,
      categories: detail.categories.map(({ id, name }) => ({ id, name })),
      options: product.options.map((option) => ({ id: option.id, name: option.name, values: option.values.map((value) => ({ id: value.id, name: value.name, photos: (detail.valuePhotos[value.id] ?? []).map((photo) => ({ id: photo.id, url: photo.url })) })) })),
      variants: product.variants.map((variant) => ({
        id: variant.id,
        combination: product.options.map((option) => ({ optionId: option.id, valueId: variant.combination[option.id] })),
        sku: variant.sku ?? null,
        salePrice: variant.salePrice,
        volumePrices: variant.volumePrices.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: tier.unitPrice })),
        purchasePrice: variant.purchasePrice ?? null,
        qrCode: variant.qrCode, status: variant.status, stock: variant.stock.quantity,
        hasOrders: detail.orderedVariantIds.has(variant.id),
      })),
    },
  });
}

/** The PUT response: the saved product and whether this save emptied the published catalog. */
export function toSaveProductResponse(detail: Detail, catalogEmptied: boolean): SaveProductResponse {
  return saveProductResponseSchema.parse({ ...toProductDetailResponse(detail), catalogEmptied });
}

export function toProductIdResponse(id: ProductId): ProductIdResponse {
  return productIdResponseSchema.parse({ id });
}

/** The company's categories A–Z as the mobile picker reads them: id and name, without counts. */
export function toProductCategoryListResponse(categories: readonly Readonly<{ id: string; name: string }>[]): ProductCategoryListResponse {
  return productCategoryListResponseSchema.parse({ categories: categories.map(({ id, name }) => ({ id, name })) });
}
