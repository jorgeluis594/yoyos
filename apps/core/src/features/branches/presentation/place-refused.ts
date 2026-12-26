import { log } from "@core/src/shared/infrastructure/logger";

/** The refusals of a named or missing place, as they reach an entry point. */
export type PlaceRefusalCode = "BRANCH_NOT_ALLOWED" | "BRANCH_REQUIRED";
export const isPlaceRefusal = (code: string): code is PlaceRefusalCode => code === "BRANCH_NOT_ALLOWED" || code === "BRANCH_REQUIRED";

/** `readsBranches: false` tells how many people are still held back by an old app. */
export function reportPlaceRefused(event: Readonly<{ companyId: string; userId: string; operation: string; code: PlaceRefusalCode; readsBranches: boolean }>) {
  log.info({ event: "place_refused", companyId: event.companyId, userId: event.userId, operation: event.operation,
    reason: event.code === "BRANCH_REQUIRED" ? "required" : "not_allowed", readsBranches: event.readsBranches }, "place_refused");
}
