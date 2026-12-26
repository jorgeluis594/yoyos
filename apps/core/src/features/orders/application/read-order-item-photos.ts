import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";

export type ReadOrderItemPhotosError = Readonly<{ code: "ORDER_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type ReadOrderItemPhotosDependencies = Readonly<{
  findOrder: (id: OrderId, companyId: CompanyId) => Promise<Result<OrderAggregate | null, ReadOrderItemPhotosError>>;
  /** Products capability: the variant's photo, or the product's first one, whatever their status or visibility. A variant without one is absent. */
  findVariantPhotos: (variantIds: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, string>, ReadOrderItemPhotosError>>;
}>;

/** The photo of each variant of the order, for the lines of its detail. */
export async function readOrderItemPhotos(input: Readonly<{ orderId: OrderId }>, access: OrderAccess, deps: ReadOrderItemPhotosDependencies):
  Promise<Result<ReadonlyMap<VariantId, string>, ReadOrderItemPhotosError>> {
  const found = await deps.findOrder(input.orderId, access.companyId);
  if (!found.success) return found;
  if (!found.data) return err({ code: "ORDER_NOT_FOUND", message: "Order is not available" });
  const photos = await deps.findVariantPhotos(found.data.items.map((item) => item.variantId));
  return photos.success ? ok(photos.data) : photos;
}
