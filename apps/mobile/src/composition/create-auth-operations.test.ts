import { createAuthOperations } from "./create-auth-operations";
import type { AuthClientBoundary, SecureSessionStorage } from "@/features/users/infrastructure/auth-adapter";
import { ok } from "@shared/functional";

test("composes the auth adapter, JWT HTTP client, and /me adapter", async () => {
  const values = new Map<string, string>();
  const storage: SecureSessionStorage = {
    getItemAsync: async (key) => values.get(key) ?? null,
    setItemAsync: async (key, value) => { values.set(key, value); },
    deleteItemAsync: async (key) => { values.delete(key); },
  };
  const session = {
    session: { id: "session-1", expiresAt: "2100-01-01T00:00:00.000Z" },
    user: { id: "user-1", email: "a@example.com" },
  };
  const jwt = `e30.${btoa(JSON.stringify({ exp: 4_102_444_800 })).replace(/=/g, "")}.sig`;
  const client: AuthClientBoundary = {
    signUp: async () => ({ data: { user: { id: "user-1" } }, error: null }),
    signIn: async () => {
      await storage.setItemAsync("yoyos_mobile_cookie", "sdk-cookie");
      return { data: { user: { id: "user-1" } }, error: null };
    },
    getSession: async () => ({ data: session, error: null }),
    token: async () => ({ data: { token: jwt }, error: null }),
    signOut: async () => ({ data: { success: true }, error: null }),
  };
  const requests: string[] = [];
  const operations = createAuthOperations(client, storage, async (input, init) => {
    requests.push(new Headers(init?.headers).get("authorization") ?? "");
    expect(input).toBe("http://localhost:3000/api/me");
    return Response.json({
      status: "ready",
      user: { id: "user-1", name: "A", companyId: "00000000-0000-4000-8000-000000000001" },
      company: { id: "00000000-0000-4000-8000-000000000001", name: "Company", country: "PE" },
      permissions: [],
      features: [],
    });
  });

  const beforeSignIn = operations.sessionGeneration();
  const result = await operations.signIn({ email: "a@example.com", password: "password" });
  expect(result).toMatchObject({ success: true, data: { status: "ready", user: { id: "user-1" } } });
  expect(operations.sessionGeneration()).toBeGreaterThan(beforeSignIn);
  expect(values.get("yoyos_mobile_cookie")).toBe("sdk-cookie");
  expect(requests).toEqual([`Bearer ${jwt}`]);
});

test("registration and account emails use Better Auth without loading or creating a company", async () => {
  let registrations = 0;
  let sessionReads = 0;
  let tokenReads = 0;
  const emailRequests: unknown[] = [];
  const client: AuthClientBoundary = {
    signUp: async (input) => { registrations++; expect(input.callbackURL).toBe("http://localhost:3000/account-verified"); return { data: { user: { id: "user-1" } }, error: null }; },
    signIn: async () => ({ data: { user: { id: "user-1" } }, error: null }),
    sendVerificationEmail: async (input) => { emailRequests.push(input); return { data: { status: true }, error: null }; },
    requestPasswordReset: async (input) => { emailRequests.push(input); return { data: { status: true }, error: null }; },
    getSession: async () => { sessionReads++; return { data: null, error: null }; },
    token: async () => { tokenReads++; return { data: null, error: null }; },
    signOut: async () => ({ data: { success: true }, error: null }),
  };
  const storage: SecureSessionStorage = { getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} };
  const operations = createAuthOperations(client, storage);
  expect(await operations.register({ name: "A", email: "a@example.com", password: "password123" })).toEqual(ok({ status: "accepted" }));
  expect(await operations.requestVerification("a@example.com")).toEqual(ok(undefined));
  expect(await operations.requestPasswordReset("a@example.com")).toEqual(ok(undefined));
  expect(registrations).toBe(1);
  expect(sessionReads).toBe(0);
  expect(tokenReads).toBe(0);
  expect(emailRequests).toEqual([
    { email: "a@example.com", callbackURL: "http://localhost:3000/account-verified" },
    { email: "a@example.com", redirectTo: "http://localhost:3000/reset-password" },
  ]);
});

test("tells the payment reader which account signed in once access is ready", async () => {
  const values = new Map<string, string>();
  const storage: SecureSessionStorage = {
    getItemAsync: async (key) => values.get(key) ?? null,
    setItemAsync: async (key, value) => { values.set(key, value); },
    deleteItemAsync: async (key) => { values.delete(key); },
  };
  const jwt = `e30.${btoa(JSON.stringify({ exp: 4_102_444_800 })).replace(/=/g, "")}.sig`;
  const client: AuthClientBoundary = {
    signUp: async () => ({ data: { user: { id: "user-1" } }, error: null }),
    signIn: async () => ({ data: { user: { id: "user-1" } }, error: null }),
    getSession: async () => ({ data: { session: { id: "s", expiresAt: "2100-01-01T00:00:00.000Z" }, user: { id: "user-1", email: "a@example.com" } }, error: null }),
    token: async () => ({ data: { token: jwt }, error: null }),
    signOut: async () => ({ data: { success: true }, error: null }),
  };
  const companyId = "00000000-0000-4000-8000-000000000001";
  const fetcher = async () => Response.json({ status: "ready", user: { id: "user-1", name: "A", companyId }, company: { id: companyId, name: "Company", country: "PE" }, permissions: [], features: [] });
  const signedIn: unknown[] = [];
  const operations = createAuthOperations(client, storage, fetcher as typeof fetch, "http://localhost:3000", () => {}, (access) => { signedIn.push(access.user.id); });
  await operations.signIn({ email: "a@example.com", password: "password" });
  expect(signedIn).toEqual(["user-1"]);
});

describe("payment reader account hook", () => {
  const companyId = "00000000-0000-4000-8000-000000000001";
  const ready = { status: "ready", user: { id: "user-1", name: "A", companyId }, company: { id: companyId, name: "Company", country: "PE" }, permissions: [], features: [] };
  const needsCompany = { status: "company_required", user: { id: "user-1", name: "A", companyId: null } };

  function harness(access: () => unknown) {
    const values = new Map<string, string>();
    const storage: SecureSessionStorage = {
      getItemAsync: async (key) => values.get(key) ?? null,
      setItemAsync: async (key, value) => { values.set(key, value); },
      deleteItemAsync: async (key) => { values.delete(key); },
    };
    const jwt = `e30.${btoa(JSON.stringify({ exp: 4_102_444_800 })).replace(/=/g, "")}.sig`;
    const client: AuthClientBoundary = {
      signUp: async () => ({ data: { user: { id: "user-1" } }, error: null }),
      signIn: async () => ({ data: { user: { id: "user-1" } }, error: null }),
      getSession: async () => ({ data: { session: { id: "s", expiresAt: "2100-01-01T00:00:00.000Z" }, user: { id: "user-1", email: "a@example.com" } }, error: null }),
      token: async () => ({ data: { token: jwt }, error: null }),
      signOut: async () => ({ data: { success: true }, error: null }),
    };
    const fetcher = async (_input: unknown, init?: RequestInit) =>
      init?.method === "POST" ? Response.json({ companyId }, { status: 201 }) : Response.json(access());
    const signedIn: string[] = [];
    const operations = createAuthOperations(client, storage, fetcher as typeof fetch, "http://localhost:3000", () => {}, (ready) => { signedIn.push(ready.user.id); });
    return { operations, signedIn };
  }

  test("tells the payment reader which account is ready after a restored session", async () => {
    const { operations, signedIn } = harness(() => ready);
    await operations.restoreSession();
    expect(signedIn).toEqual(["user-1"]);
  });

  test("tells the payment reader which account is ready after the company is completed", async () => {
    let current: unknown = needsCompany;
    const { operations, signedIn } = harness(() => current);
    current = ready;
    const result = await operations.completeCompany({ name: "Company", country: "PE" });
    expect(result.success).toBe(true);
    expect(signedIn).toEqual(["user-1"]);
  });

  test("does not tell the payment reader when the session needs a company", async () => {
    const { operations, signedIn } = harness(() => needsCompany);
    await operations.restoreSession();
    await operations.signIn({ email: "a@example.com", password: "password" });
    expect(signedIn).toEqual([]);
  });
});

test("tells the reader when the permission is lost and when the access is switched off", async () => {
  const companyId = "00000000-0000-4000-8000-000000000001";
  const base = { user: { id: "user-1", name: "A", companyId }, company: { id: companyId, name: "Company", country: "PE" } };
  let answer: object = { status: "ready", ...base, permissions: ["payment_reader.use"], features: [] };
  const jwt = `e30.${btoa(JSON.stringify({ exp: 4_102_444_800 })).replace(/=/g, "")}.sig`;
  const client = {
    getSession: async () => ({ data: { session: { id: "s", expiresAt: "2100-01-01T00:00:00.000Z" }, user: { id: "user-1", email: "a@example.com" } }, error: null }),
    token: async () => ({ data: { token: jwt }, error: null }),
  } as unknown as AuthClientBoundary;
  const storage: SecureSessionStorage = { getItemAsync: async () => null, setItemAsync: async () => undefined, deleteItemAsync: async () => undefined };
  const onSignedIn = jest.fn();
  const onDeactivated = jest.fn();
  const operations = createAuthOperations(client, storage, async () => Response.json(answer), undefined, undefined, onSignedIn, onDeactivated);
  await operations.restoreSession();
  await operations.refreshAccess();
  expect(onSignedIn).toHaveBeenCalledTimes(1);
  answer = { status: "ready", ...base, permissions: [], features: [] };
  await operations.refreshAccess();
  expect(onSignedIn).toHaveBeenLastCalledWith(expect.objectContaining({ permissions: [] }));
  answer = { status: "deactivated", ...base };
  await operations.refreshAccess();
  await operations.refreshAccess();
  expect(onDeactivated).toHaveBeenCalledTimes(1);
});
