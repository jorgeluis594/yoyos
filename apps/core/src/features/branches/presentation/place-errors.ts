import { apiErrorResponseSchema, type ApiErrorCode } from "@shared/contracts/registration";
import { inDoubt, RequestError } from "@core/app/lib/request";

export type PlaceProblem = ApiErrorCode | "IN_DOUBT" | "UNKNOWN";

export function placeProblem(error: unknown): PlaceProblem {
  if (inDoubt(error)) return "IN_DOUBT";
  const body = apiErrorResponseSchema.safeParse((error as RequestError).body);
  return body.success ? body.data.code : "UNKNOWN";
}
