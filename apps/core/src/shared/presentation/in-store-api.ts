import type { Response } from "express";
import { ZodError } from "zod";
import { apiError } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";

/** Sends the body `build` parses against its contract; one that does not fit it is logged with its route and answers 500. */
export function sendParsed(response: Response, route: string, build: () => unknown, status = 200) {
  try {
    return response.status(status).json(build());
  } catch (cause) {
    if (!(cause instanceof ZodError)) throw cause;
    log.error({ event: "in_store_api_response_invalid", route, errorCode: "INVALID_STORED_DATA", err: cause }, "in_store_api_response_invalid");
    return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
}
