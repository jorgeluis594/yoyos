import type { Response } from "express";
import type { OrderPlace } from "@shared/contracts/branches";
import { branchesFeature } from "@core/src/features/business-features/domain/feature";
import { orders } from "@core/src/features/orders/composition";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { PrivateLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { readsBranches } from "@core/src/shared/presentation/reads-branches";

/** The `place` of an order for a client that knows branches, in a business with the feature on; otherwise there is none. */
export async function orderPlaceFor(orderId: OrderId, client: Readonly<{ readsBranches: boolean; features: readonly string[] }>): Promise<OrderPlace | undefined> {
  if (!client.readsBranches || !client.features.includes(branchesFeature)) return undefined;
  return orders.describePlace(orderId);
}

/** The same for an API request. Every route that answers an order goes through it. */
export const requestOrderPlace = (orderId: OrderId, response: Response<unknown, PrivateLocals>) =>
  orderPlaceFor(orderId, { readsBranches: readsBranches(response.req), features: response.locals.auth.features });
