import { z } from "zod";
import type { ApiErrorCode } from "./registration";

/** What a deletion covers: a person without a business, a person of a business that continues, or the whole business. */
export const deletionScopeSchema = z.enum(["account", "membership", "company"]);

const email = z.string().min(1);
/** Answer of `GET /api/account-deletion`. Unknown fields are dropped, so an installed app keeps reading it when core adds one. */
export const deletionPreviewSchema = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("account"), email }).readonly(),
  z.object({
    scope: z.literal("membership"), email, companyName: z.string(),
    otherAdministrator: z.boolean(), attendsChats: z.boolean(), readsPayments: z.boolean(), assistants: z.boolean(),
  }).readonly(),
  z.object({
    scope: z.literal("company"), email, companyName: z.string(), otherPeople: z.boolean(),
    taxDocuments: z.object({ any: z.boolean(), unconfirmed: z.int().nonnegative() }).readonly(),
  }).readonly(),
]);

/** `POST /api/account-deletion`: the password and the scope the person saw. */
export const deleteAccountRequestSchema = z.object({ password: z.string().min(1).max(128), scope: deletionScopeSchema }).readonly();
export const deleteAccountResponseSchema = z.object({ deleted: deletionScopeSchema }).readonly();

/** `POST /api/account-deletion/check`, without a session: whether the account still exists, by id. */
// PostgreSQL text cannot hold a NUL character.
export const checkAccountDeletionRequestSchema = z.object({ userId: z.string().min(1).max(128).refine((value) => !value.includes("\0")) }).readonly();
export const checkAccountDeletionResponseSchema = z.object({ exists: z.boolean() }).readonly();

/** The HTTP status of each refusal of these routes. */
export const accountDeletionErrorStatus = {
  INVALID_INPUT: 400,
  UNAUTHENTICATED: 401,
  EMAIL_VERIFICATION_REQUIRED: 403,
  DELETION_SCOPE_CHANGED: 409,
  ACCOUNT_NOT_FOUND: 410,
  PASSWORD_INCORRECT: 422,
  RATE_LIMITED: 429,
  SERVICE_UNAVAILABLE: 503,
} as const satisfies Partial<Record<ApiErrorCode, number>>;

export type DeletionScope = z.infer<typeof deletionScopeSchema>;
export type DeletionPreview = z.infer<typeof deletionPreviewSchema>;
export type DeleteAccountRequest = z.infer<typeof deleteAccountRequestSchema>;
export type DeleteAccountResponse = z.infer<typeof deleteAccountResponseSchema>;
export type CheckAccountDeletionRequest = z.infer<typeof checkAccountDeletionRequestSchema>;
export type CheckAccountDeletionResponse = z.infer<typeof checkAccountDeletionResponseSchema>;
