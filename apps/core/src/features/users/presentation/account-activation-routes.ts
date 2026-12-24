import express from "express";
import type { IncomingHttpHeaders } from "node:http";
import type { Result } from "@shared/result";
import { apiError } from "@core/src/shared/infrastructure/api-auth-middleware";
import type { ActivateAccountError, ActivateAccountInput, ActivateAccountOutcome } from "@core/src/features/users/application/activate-account";
import { accountActivationRequestSchema, accountActivationResponseSchema, signupIssues } from "@core/src/features/users/presentation/account-signup-schemas";

/** The session is the list of `Set-Cookie` values of the sign-in. */
type Activate = (input: ActivateAccountInput, headers: IncomingHttpHeaders) => Promise<Result<ActivateAccountOutcome<readonly string[]>, ActivateAccountError>>;

/** Used only by the activation page. The token authorizes it; only JSON is read, so another site's form cannot sign a browser into an account. */
export function accountActivationRoutes({ activate }: Readonly<{ activate: Activate }>) {
  const router = express.Router();
  router.post("/", async (request, response) => {
    response.set("Cache-Control", "no-store");
    const parsed = accountActivationRequestSchema.safeParse(request.body);
    if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid activation", signupIssues(parsed.error));
    const result = await activate(parsed.data, request.headers);
    if (!result.success) return result.error.code === "INVALID_INPUT"
      ? apiError(response, 400, "INVALID_INPUT", "Invalid activation", result.error.fields.map((field) => ({ field, reason: "INVALID_VALUE" })))
      : apiError(response, 503, "SERVICE_UNAVAILABLE", "Activation unavailable");
    const output = accountActivationResponseSchema.safeParse(result.data);
    if (!output.success) return apiError(response, 500, "INTERNAL_ERROR", "Invalid activation response");
    if (result.data.status === "activated") for (const cookie of result.data.session) response.append("Set-Cookie", cookie);
    return response.json(output.data);
  });
  return router;
}
