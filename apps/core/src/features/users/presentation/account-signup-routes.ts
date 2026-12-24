import { createHash, timingSafeEqual } from "node:crypto";
import express, { type RequestHandler } from "express";
import type { Result } from "@shared/result";
import { apiError } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";
import type { SignUpAccountError, SignUpAccountInput, SignUpAccountOutcome } from "@core/src/features/users/application/sign-up-account";
import { accountSignupRequestSchema, accountSignupResponseSchema, signupIssues } from "@core/src/features/users/presentation/account-signup-schemas";

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Refuses the same way whether the operation is off or the key is missing or wrong. */
function requireSignupKey(key: string): RequestHandler {
  return (request, response, next) => {
    const sent = /^Bearer (.+)$/.exec(request.get("authorization") ?? "")?.[1];
    const reason = !key ? "off" : sent === undefined ? "missing_key" : timingSafeEqual(digest(sent), digest(key)) ? null : "wrong_key";
    if (reason === null) return next();
    log.warn({ event: "account_signup_refused", reason }, "account_signup_refused");
    apiError(response, 401, "UNAUTHENTICATED", "Unauthorized");
  };
}

/** Private operation of the sales agent. Mounted before the "/api" parser: the body is read only after the key. */
export function accountSignupRoutes({ key, signUp }: Readonly<{ key: string; signUp: (input: SignUpAccountInput) => Promise<Result<SignUpAccountOutcome, SignUpAccountError>> }>) {
  const router = express.Router();
  router.post("/", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); }, requireSignupKey(key), express.json({ limit: "100kb" }), async (request, response) => {
    const parsed = accountSignupRequestSchema.safeParse(request.body);
    if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid signup", signupIssues(parsed.error));
    const result = await signUp(parsed.data);
    if (!result.success) return result.error.code === "SIGNUP_LIMIT_REACHED"
      ? apiError(response, 429, "RATE_LIMITED", "Daily signup limit reached")
      : apiError(response, 503, "SERVICE_UNAVAILABLE", "Signup unavailable");
    const output = accountSignupResponseSchema.safeParse(result.data);
    return output.success ? response.json(output.data) : apiError(response, 500, "INTERNAL_ERROR", "Invalid signup response");
  });
  return router;
}
