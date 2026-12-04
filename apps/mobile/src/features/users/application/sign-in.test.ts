import { err, ok } from "@shared/functional";
import { register } from "./register";
import { restoreSession } from "./restore-session";
import { signIn } from "./sign-in";

const access = { status: "company_required" as const, user: { id: "user-1", name: "A", companyId: null }, company: null };

test("sign-in reports invalid input at the credentials step without contacting the server", async () => {
  let calls = 0;
  const dependencies = { signIn: async () => { calls++; return ok(undefined); }, readAccess: async () => ok(access) };
  const expected = err({
    code: "SIGN_IN_INTERRUPTED", message: "Invalid sign-in input", step: "credentials",
    cause: { code: "INVALID_INPUT", message: "Invalid sign-in input" },
  });
  expect(await signIn({ email: "bad", password: "pw" }, dependencies)).toEqual(expected);
  expect(await signIn({ email: "a@example.com", password: "" }, dependencies)).toEqual(expected);
  expect(calls).toBe(0);
});

test("sign-in reports rejected credentials and does not load access", async () => {
  const cause = { code: "INVALID_CREDENTIALS" as const, message: "nope" };
  let reads = 0;
  const result = await signIn({ email: "a@example.com", password: "pw" }, {
    signIn: async () => err(cause),
    readAccess: async () => { reads++; return ok(access); },
  });
  expect(result).toEqual(err({ code: "SIGN_IN_INTERRUPTED", message: "Sign-in failed", step: "credentials", cause }));
  expect(reads).toBe(0);
});

test("sign-in reports an access failure after valid credentials at the access step", async () => {
  const cause = { code: "NETWORK_ERROR" as const, message: "offline" };
  const result = await signIn({ email: "a@example.com", password: "pw" }, { signIn: async () => ok(undefined), readAccess: async () => err(cause) });
  expect(result).toEqual(err({ code: "SIGN_IN_INTERRUPTED", message: "Unable to load access", step: "access", cause }));
});

test("restore treats an expired session as signed out but surfaces other access failures", async () => {
  const expired = err({ code: "UNAUTHENTICATED" as const, message: "expired" });
  expect(await restoreSession({ restoreSession: async () => ok("active"), readAccess: async () => expired })).toEqual(ok(null));
  expect(await restoreSession({ restoreSession: async () => ok("active"), readAccess: async () => ok(access) })).toEqual(ok(access));
  const failed = err({ code: "SERVER_ERROR" as const, message: "boom" });
  expect(await restoreSession({ restoreSession: async () => failed, readAccess: async () => ok(access) })).toEqual(failed);
});

test("registration describes invalid input and authentication failures with stable codes and messages", async () => {
  const account = { name: "Ana", email: "ana@example.com", password: " pass word " };
  expect(await register({ ...account, name: "" }, { registerAccount: async () => ok(undefined) })).toEqual(err({
    code: "REGISTRATION_FAILED", message: "Invalid registration input", cause: { code: "INVALID_INPUT", message: "Invalid registration input" },
  }));
  const cause = { code: "INVALID_CREDENTIALS" as const, message: "taken" };
  expect(await register(account, { registerAccount: async () => err(cause) })).toEqual(err({
    code: "REGISTRATION_FAILED", message: "Unable to register account", cause,
  }));
});
