import express, { type Response } from "express";
import { contactNamesRequestSchema, contactNamesResponseSchema } from "@shared/contracts/contact-names";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";
import type { Result } from "@shared/result";
import { findContactNames } from "@core/src/features/contacts/composition";
import type { ContactIdentity, ContactName, FindContactNamesError, FindContactNamesInput } from "@core/src/features/contacts/application/find-contact-names";

export type ContactNameRoutesDependencies = Readonly<{
  findContactNames: (input: FindContactNamesInput) => Promise<Result<readonly ContactName[], FindContactNamesError>>;
}>;

/** Authenticated: mounted after `requireApiCompany`. `POST /api/contacts/names`: 200, 400, 503. Never cached: names change with the customers. */
export function createContactNameRoutes(deps: ContactNameRoutesDependencies) {
  const router = express.Router();
  router.post("/names", requireApiPermission("chats.attend"), async (request, response: Response<unknown, PrivateLocals>) => {
    const started = performance.now();
    const input = contactNamesRequestSchema.safeParse(request.body);
    if (!input.success) return apiError(response, 400, "INVALID_INPUT", "Invalid contacts");
    const found = await deps.findContactNames({ contacts: input.data.contacts as ContactIdentity[] });
    if (!found.success) {
      if (found.error.code === "INVALID_INPUT") return apiError(response, 400, "INVALID_INPUT", "Invalid contacts");
      return apiError(response, 503, "SERVICE_UNAVAILABLE", "Contact names unavailable");
    }
    const body = contactNamesResponseSchema.safeParse({ version: 1, contacts: found.data });
    if (!body.success) {
      log.error({ event: "contact_names_response_invalid", errorCode: "INVALID_STORED_DATA" }, "contact_names_response_invalid");
      return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
    }
    log.debug({ event: "contact_names_read", requested: input.data.contacts.length, found: found.data.length, durationMs: Math.round(performance.now() - started) }, "contact_names_read");
    return response.set("Cache-Control", "no-store").json(body.data);
  });
  return router;
}

export const contactNameRoutes = createContactNameRoutes({ findContactNames });
