import express, { type Request, type Response } from "express";
import {
  accountDeletionErrorStatus, checkAccountDeletionRequestSchema, checkAccountDeletionResponseSchema, deleteAccountRequestSchema,
  deleteAccountResponseSchema, deletionPreviewSchema,
} from "@shared/contracts/account-deletion";
import type { CompanyId, UserId } from "@shared/identity";
import { apiError, type AuthenticatedLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { auth } from "@core/src/shared/infrastructure/auth";
import { createFixedWindowLimiter } from "@core/src/shared/infrastructure/fixed-window-limiter";
import { accountDeletion } from "@core/src/features/account-deletion/composition";
import type { DeleteAccountError } from "@core/src/features/account-deletion/application/delete-account";

type Locals = Response<unknown, AuthenticatedLocals>;

function refusal(response: Response, code: DeleteAccountError["code"]) {
  switch (code) {
    case "ACCOUNT_NOT_FOUND": return apiError(response, accountDeletionErrorStatus.ACCOUNT_NOT_FOUND, code, "The account no longer exists");
    case "PASSWORD_INCORRECT": return apiError(response, accountDeletionErrorStatus.PASSWORD_INCORRECT, code, "Wrong password");
    case "DELETION_SCOPE_CHANGED": return apiError(response, accountDeletionErrorStatus.DELETION_SCOPE_CHANGED, code, "What the deletion covers changed");
    case "TOO_MANY_ATTEMPTS": return apiError(response, accountDeletionErrorStatus.RATE_LIMITED, "RATE_LIMITED", "Too many attempts");
    case "PERSISTENCE_UNAVAILABLE": return apiError(response, accountDeletionErrorStatus.SERVICE_UNAVAILABLE, "SERVICE_UNAVAILABLE", "Account deletion unavailable");
  }
}

const invalid = (response: Response) => apiError(response, accountDeletionErrorStatus.INVALID_INPUT, "INVALID_INPUT", "Invalid account deletion request");
const unverified = (response: Response) => apiError(response, accountDeletionErrorStatus.EMAIL_VERIFICATION_REQUIRED, "EMAIL_VERIFICATION_REQUIRED", "Email verification required");

/** The browser forgets the session that no longer exists. */
async function clearSessionCookie(request: Request, response: Response) {
  if (!request.headers.cookie) return;
  const { sessionToken } = (await auth.$context).authCookies;
  const { path, secure, httpOnly } = sessionToken.attributes;
  response.clearCookie(sessionToken.name, { path, secure, httpOnly, sameSite: "lax" });
}

/** For any signed-in person with a verified email, with or without a business, deactivated included: mounted before `requireApiCompany`. */
export const accountDeletionRoutes = express.Router();

accountDeletionRoutes.get("/", async (_request, response: Locals) => {
  const { status, user } = response.locals.auth;
  if (status === "verification_required") return unverified(response);
  const result = await accountDeletion.preview({ userId: user.id as UserId });
  if (!result.success) return refusal(response, result.error.code);
  const output = deletionPreviewSchema.safeParse(result.data);
  return output.success ? response.json(output.data) : apiError(response, 500, "INTERNAL_ERROR", "Invalid account deletion response");
});

accountDeletionRoutes.post("/", async (request, response: Locals) => {
  const { status, user, company } = response.locals.auth;
  if (status === "verification_required") return unverified(response);
  const input = deleteAccountRequestSchema.safeParse(request.body);
  if (!input.success) return invalid(response);
  const result = await accountDeletion.delete(input.data, { userId: user.id as UserId }, (company?.id ?? null) as CompanyId | null);
  if (!result.success) return refusal(response, result.error.code);
  await clearSessionCookie(request, response);
  return response.json(deleteAccountResponseSchema.parse({ deleted: result.data.deleted }));
});

// Per client IP; per process.
const checks = createFixedWindowLimiter(30, 60_000);

/** Without a session, mounted before the access of a request is loaded. */
export const accountDeletionCheckRoutes = express.Router();

accountDeletionCheckRoutes.post("/", async (request, response) => {
  if (!checks(request.ip ?? "").allowed) return apiError(response, accountDeletionErrorStatus.RATE_LIMITED, "RATE_LIMITED", "Too many requests");
  const input = checkAccountDeletionRequestSchema.safeParse(request.body);
  if (!input.success) return invalid(response);
  const result = await accountDeletion.check(input.data.userId as UserId);
  if (!result.success) return refusal(response, result.error.code);
  return response.json(checkAccountDeletionResponseSchema.parse(result.data));
});
