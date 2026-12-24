import { z } from "zod";
import { emailAddressSchema } from "@core/src/features/users/application/account-links";
import { parseAccountName } from "@core/src/features/users/domain/account-activation";

const accountName = z.string().transform((value, context) => {
  const name = parseAccountName(value);
  if (name.success) return name.data;
  context.addIssue({ code: "custom", message: "Invalid name" });
  return z.NEVER;
});

/** Strict, so a mistyped field is refused instead of lost in silence. */
export const accountSignupRequestSchema = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(emailAddressSchema),
  name: accountName.optional(),
  storeName: accountName.optional(),
});

export const accountSignupResponseSchema = z.object({ status: z.enum(["email_sent", "email_not_sent", "account_exists"]) });

/** The password and the name are judged by the use case, which reports all the wrong ones together. */
export const accountActivationRequestSchema = z.strictObject({ token: z.string(), password: z.string(), name: z.string().optional() });

export const accountActivationResponseSchema = z.object({ status: z.enum(["activated", "already_active", "unusable"]) });

export function signupIssues(error: z.ZodError) {
  return error.issues.flatMap((issue) => issue.code === "unrecognized_keys"
    ? issue.keys.map((field) => ({ field, reason: "UNKNOWN_FIELD" }))
    : [{ field: issue.path.join(".") || "body", reason: "INVALID_VALUE" }]);
}
