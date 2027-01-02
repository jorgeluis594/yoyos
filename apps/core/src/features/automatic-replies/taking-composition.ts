import type { OrderId } from "@core/src/features/orders/domain/order";
import { touchTakings as touch } from "@core/src/features/automatic-replies/application/taking/touch-taking";
import { markTakingsDue } from "@core/src/features/automatic-replies/infrastructure/taking-repository";

/** What `orders` calls inside its transactions, apart from `composition.ts` so that it does not bring the replies with it. */
export const touchTakings = (orderIds: readonly OrderId[]) => touch(orderIds, { markTakingsDue, clock: () => new Date() });
