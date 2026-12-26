import type { Response } from "express";
import { apiError, type PrivateLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { logPlaceRefused, placeRefusalAnswer, workplaceAccess, type PlaceOperation } from "@core/src/composition/stock-places";
import type { WarehouseRefusal } from "@core/src/features/branches/domain/workplaces";

/** Logs and answers a warehouse the person may not use, or did not name when they have several. */
export function sendPlaceRefusal(response: Response, operation: PlaceOperation, refusal: WarehouseRefusal, readsBranches: boolean) {
  logPlaceRefused(workplaceAccess(response.locals.auth as PrivateLocals["auth"]), operation, refusal, readsBranches);
  const answer = placeRefusalAnswer(refusal, readsBranches);
  return apiError(response, answer.status, answer.code, answer.message);
}
