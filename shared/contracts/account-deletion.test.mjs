import assert from "node:assert/strict";
import { test } from "node:test";
import { accountDeletionErrorStatus, checkAccountDeletionRequestSchema, checkAccountDeletionResponseSchema, deleteAccountRequestSchema, deleteAccountResponseSchema, deletionPreviewSchema } from "./account-deletion.ts";
import { apiErrorResponseSchema } from "./registration.ts";

const account = { scope: "account", email: "luis@example.test" };
const membership = { scope: "membership", email: "luis@example.test", companyName: "Kira Store", otherAdministrator: false, attendsChats: true, readsPayments: false, assistants: false };
const company = { scope: "company", email: "rosa@example.test", companyName: "Kira Store", otherPeople: true, taxDocuments: { any: true, unconfirmed: 2 } };

test("the preview accepts the three cases and refuses one that mixes fields of two", () => {
  for (const preview of [account, membership, company]) assert.deepEqual(deletionPreviewSchema.parse(preview), preview);
  for (const mixed of [{ ...account, companyName: "Kira Store" }, { ...membership, otherPeople: true }, { ...company, attendsChats: true }, { ...membership, scope: "company" }])
    assert(!deletionPreviewSchema.safeParse(mixed).success);
});

test("the requests and answers take the scope and a password of 1 to 128 characters", () => {
  assert(deleteAccountRequestSchema.safeParse({ password: "x".repeat(128), scope: "company" }).success);
  for (const body of [{ password: "", scope: "account" }, { password: "x".repeat(129), scope: "account" }, { password: "secret", scope: "everything" }])
    assert(!deleteAccountRequestSchema.safeParse(body).success);
  assert.deepEqual(deleteAccountResponseSchema.parse({ deleted: "membership" }), { deleted: "membership" });
  assert(checkAccountDeletionRequestSchema.safeParse({ userId: "opaque-user" }).success);
  assert(!checkAccountDeletionRequestSchema.safeParse({ userId: "" }).success);
  assert.deepEqual(checkAccountDeletionResponseSchema.parse({ exists: false }), { exists: false });
});

test("every refusal of the deletion routes passes the shared error schema with its status", () => {
  assert.deepEqual(accountDeletionErrorStatus, { INVALID_INPUT: 400, UNAUTHENTICATED: 401, EMAIL_VERIFICATION_REQUIRED: 403, DELETION_SCOPE_CHANGED: 409, ACCOUNT_NOT_FOUND: 410, PASSWORD_INCORRECT: 422, RATE_LIMITED: 429, SERVICE_UNAVAILABLE: 503 });
  for (const code of Object.keys(accountDeletionErrorStatus)) assert(apiErrorResponseSchema.safeParse({ error: "Refused", code }).success, code);
});
