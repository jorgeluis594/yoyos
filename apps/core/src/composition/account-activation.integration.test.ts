import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import pg from "pg";
import { afterAll, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import express from "express";
import { app } from "@core/src/app";
import { loader as invitationsLoader } from "@core/app/routes/invitations";
import { systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { createEventBusRuntime } from "@core/src/composition/event-bus";
import { bootstrapEventHandlers, createMainPlaces } from "@core/src/composition/event-handlers";
import { branches } from "@core/src/features/branches/composition";
import { permissionsOf } from "@core/src/features/users";
import type { CompanyId, UserId } from "@shared/identity";
import type { SendEmail } from "@core/src/shared/emails/application/send-email";
import { checkActivation, createAccountSignupRouter } from "@core/src/composition/account-signups";
import { createTestCompany } from "@core/src/features/products/infrastructure/product-seed";

const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const mailpit = process.env.MAILPIT_URL ?? "http://127.0.0.1:8025";
const password = "new-password-456";
const oldPassword = "test-password-123";
const emails: string[] = [];
const seeded: CompanyId[] = [];
const servers: Server[] = [];
// Reads companies across tenants, to count the stores an activation left.
const admin = new pg.Pool({ connectionString: process.env.MIGRATION_TEST_DATABASE_URL });

async function listen(application: express.Express): Promise<string> {
  const server = application.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind");
  return `http://127.0.0.1:${address.port}`;
}
const base = await listen(app);

function newEmail(): string {
  const email = `activation-${randomUUID()}@example.test`;
  emails.push(email);
  return email;
}
const newStoreName = () => `Kira ${randomUUID().slice(0, 8)}`;

/** Signs up through its own route with a captured transport and returns the token of the link sent. */
async function signUp(input: { email: string; name?: string; storeName?: string }, key = process.env.ACCOUNT_SIGNUP_KEY ?? ""): Promise<string> {
  let text = "";
  const send: SendEmail = async (message) => { text = message.text; return ok({ emailId: randomUUID() }); };
  const at = await listen(express().use("/api/account-signups", createAccountSignupRouter({ key, sendEmail: send })));
  const response = await fetch(`${at}/api/account-signups`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify(input) });
  expect(await response.json()).toEqual({ status: "email_sent" });
  return /\/activate-account\?token=([0-9a-f-]{36}\.[A-Za-z0-9_-]{43})/.exec(text)?.[1] ?? "";
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, { method: "POST", headers: { origin, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

async function activate(token: string, input: { password?: string; name?: string } = {}, headers: Record<string, string> = {}) {
  const response = await post("/api/account-activations", { token, password, ...input }, headers);
  const cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  return { status: response.status, body: await response.json(), cache: response.headers.get("cache-control"), cookie };
}

const link = async (token: string) => {
  const checked = await checkActivation(token);
  return checked.success ? checked.data : checked.error;
};
const signIn = async (email: string, secret: string) => (await post("/api/auth/sign-in/email", { email, password: secret })).status;
const sessionOf = async (cookie: string) => (await (await fetch(`${base}/api/auth/get-session`, { headers: { cookie } })).json()) as { user: { email: string; name: string } } | null;
const userOf = (email: string) => systemPrisma.user.findUniqueOrThrow({ where: { email }, include: { accounts: true, accountSignup: true, sessions: true } });
const storesNamed = async (name: string) => (await admin.query<{ id: string; country: string }>('SELECT "id", "country" FROM "Company" WHERE "name" = $1', [name])).rows;

async function register(email: string, name: string) {
  expect((await post("/api/auth/sign-up/email", { name, email, password: oldPassword })).status).toBe(200);
}

/** The newest link holding `part` among the emails to this address; the account emails are sent without waiting. */
async function mailedLink(email: string, part: string): Promise<string> {
  let link = "";
  await vi.waitFor(async () => {
    const found = await (await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json() as { messages: { ID: string }[] };
    for (const { ID } of found.messages) {
      const message = await (await fetch(`${mailpit}/api/v1/message/${ID}`)).json() as { Text: string };
      link = message.Text.split(/[\s<>()[\]]+/).find((word) => word.includes(part)) ?? link;
    }
    expect(link).not.toBe("");
  }, { timeout: 10_000 });
  return link;
}

async function seedCompany(name: string) {
  const id = randomUUID() as CompanyId;
  seeded.push(id);
  await withTenantIsolation(id, async () => await createTestCompany({ data: { id, name, country: "PE" } }));
  return id;
}

afterAll(async () => {
  const users = await systemPrisma.user.findMany({ where: { email: { in: emails } }, select: { companyId: true } });
  const companies = new Set([...seeded, ...users.flatMap((user) => user.companyId ? [user.companyId as CompanyId] : [])]);
  for (const id of companies) await withTenantIsolation(id, async () => await systemPrisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.company_id', ${id}, true)`;
    await tx.teamInvitation.deleteMany();
  }));
  await systemPrisma.user.deleteMany({ where: { email: { in: emails } } });
  for (const id of companies) await withTenantIsolation(id, async () => await systemPrisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.company_id', ${id}, true)`;
    await tx.branch.deleteMany({ where: { companyId: id } });
    await tx.warehouse.deleteMany({ where: { companyId: id } });
    await tx.company.delete({ where: { id } });
  }));
  await admin.end();
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
});

test("activating verifies the email, creates the store in Peru with the person as administrator and signs in", async () => {
  const email = newEmail();
  const storeName = newStoreName();
  const token = await signUp({ email, name: "Rosa Díaz", storeName });
  const answer = await activate(token);
  expect(answer).toMatchObject({ status: 200, body: { status: "activated" }, cache: "no-store" });
  expect(await sessionOf(answer.cookie)).toMatchObject({ user: { email, name: "Rosa Díaz" } });
  const user = await userOf(email);
  expect(await storesNamed(storeName)).toEqual([{ id: user.companyId, country: "PE" }]);
  expect(user).toMatchObject({ emailVerified: true, companyRole: "admin", accountSignup: { storeName: null } });
  expect(user.accounts).toMatchObject([{ providerId: "credential", accountId: user.id }]);
  expect(user.sessions).toHaveLength(1);
  expect(await signIn(email, password)).toBe(200);
});

test("the store of an activation gets its main branch and warehouse once the job runs, and its person sells there", async () => {
  type Runtime = ReturnType<typeof createEventBusRuntime>;
  const events = globalThis as typeof globalThis & { __yoyosEvents?: Runtime };
  const runtime = createEventBusRuntime(true);
  events.__yoyosEvents = runtime;
  await runtime.provider.start();
  const registered = await bootstrapEventHandlers(runtime.provider, [createMainPlaces])();
  if (!registered.success) throw new Error(registered.error.message);
  try {
    const email = newEmail();
    expect((await activate(await signUp({ email, name: "Rosa", storeName: newStoreName() }))).body).toEqual({ status: "activated" });
    const user = await userOf(email);
    const access = { companyId: user.companyId as CompanyId, userId: user.id as UserId, permissions: permissionsOf("admin"), features: [] };
    await vi.waitFor(async () => expect((await branches.loadWorkplaces(access)).success).toBe(true), { timeout: 15_000 });
    expect(await branches.loadWorkplaces(access)).toMatchObject({ success: true, data: {
      sellsIn: [{ name: "Principal", isMain: true, warehouse: { name: "Principal" } }], warehouses: [{ name: "Principal" }] } });
  } finally { await registered.data(); await runtime.provider.stop(); delete events.__yoyosEvents; }
});

test("opening the link several times does not spend it", async () => {
  const email = newEmail();
  const token = await signUp({ email, name: "Rosa" });
  const before = await userOf(email);
  for (let opening = 0; opening < 3; opening++) expect(await link(token)).toEqual({ state: "usable", email, needsName: false });
  expect(await userOf(email)).toEqual(before);
  expect((await activate(token)).body).toEqual({ status: "activated" });
  expect((await userOf(email)).companyId).toBeNull();
});

test("the first link stops working after a repeated signup and the second creates the store", async () => {
  const email = newEmail();
  const storeName = newStoreName();
  const first = await signUp({ email, name: "Rosa", storeName });
  const second = await signUp({ email });
  expect(await link(first)).toEqual({ state: "unusable" });
  expect(await activate(first)).toMatchObject({ status: 200, body: { status: "unusable" }, cookie: "" });
  expect((await userOf(email)).emailVerified).toBe(false);
  expect((await activate(second)).body).toEqual({ status: "activated" });
  expect(await storesNamed(storeName)).toHaveLength(1);
});

test("replaced and expired links of an active account say it is active and change nothing", async () => {
  const email = newEmail();
  const first = await signUp({ email, name: "Rosa" });
  const second = await signUp({ email });
  expect((await activate(second)).body).toEqual({ status: "activated" });
  await systemPrisma.accountSignup.updateMany({ where: { user: { email } }, data: { expiresAt: new Date("2020-01-01") } });
  const before = await userOf(email);
  for (const token of [first, second]) {
    expect(await link(token)).toEqual({ state: "active" });
    expect(await activate(token, { password: "another-password-789" })).toMatchObject({ status: 200, body: { status: "already_active" }, cookie: "" });
  }
  expect(await userOf(email)).toEqual(before);
});

test("an expired link activates nothing and a wrong password spends nothing", async () => {
  const email = newEmail();
  const token = await signUp({ email });
  const refused = await activate(token, { password: "short" });
  expect(refused).toMatchObject({ status: 400, body: { code: "INVALID_INPUT", issues: [{ field: "name" }, { field: "password" }] } });
  expect((await userOf(email)).accounts).toEqual([]);
  await systemPrisma.accountSignup.updateMany({ where: { user: { email } }, data: { expiresAt: new Date("2020-01-01") } });
  expect(await link(token)).toEqual({ state: "unusable" });
  expect((await activate(token, { name: "Rosa" })).body).toEqual({ status: "unusable" });
  expect((await userOf(email)).emailVerified).toBe(false);
});

test("an activation reads only strict JSON", async () => {
  const email = newEmail();
  const token = await signUp({ email, name: "Rosa" });
  const form = await fetch(`${base}/api/account-activations`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token, password }) });
  expect(form.status).toBe(400);
  const malformed = await fetch(`${base}/api/account-activations`, { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
  expect(await malformed.json()).toMatchObject({ code: "INVALID_INPUT" });
  expect((await post("/api/account-activations", { token, password, extra: true })).status).toBe(400);
  expect((await userOf(email)).emailVerified).toBe(false);
});

test("two simultaneous activations create one store", async () => {
  const email = newEmail();
  const storeName = newStoreName();
  const token = await signUp({ email, name: "Rosa", storeName });
  const answers = await Promise.all([activate(token), activate(token)]);
  expect(answers.map((answer) => answer.body.status).sort()).toEqual(["activated", "already_active"]);
  expect(await storesNamed(storeName)).toHaveLength(1);
});

test("a signup repeated while the form is open makes saving answer unusable", async () => {
  const email = newEmail();
  const token = await signUp({ email, name: "Rosa" });
  expect(await link(token)).toMatchObject({ state: "usable" });
  await signUp({ email });
  const before = await userOf(email);
  expect((await activate(token)).body).toEqual({ status: "unusable" });
  expect(await userOf(email)).toEqual(before);
});

test("a valid invitation leaves the account without a store and the invitation screen offers it", async () => {
  const email = newEmail();
  const storeName = newStoreName();
  const inviting = await seedCompany("Tienda de Ana");
  const owner = newEmail();
  await register(owner, "Ana");
  await systemPrisma.user.update({ where: { email: owner }, data: { emailVerified: true, companyId: inviting, companyRole: "admin" } });
  const invitedByUserId = (await userOf(owner)).id;
  await withTenantIsolation(inviting, async () => await systemPrisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.company_id', ${inviting}, true)`;
    await tx.teamInvitation.create({ data: { id: randomUUID(), email, role: "seller", invitedByUserId, sentAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000) } });
  }));
  const token = await signUp({ email, name: "Rosa", storeName });
  const answer = await activate(token);
  expect(answer.body).toEqual({ status: "activated" });
  expect((await userOf(email)).companyId).toBeNull();
  expect(await storesNamed(storeName)).toEqual([]);
  const screen = await invitationsLoader({ request: new Request(`${origin}/invitations?from=app`, { headers: { cookie: answer.cookie } }), params: {}, context: {} } as never);
  expect(screen).toMatchObject({ state: "offered", invitations: [{ companyName: "Tienda de Ana", role: "seller" }] });
});

test("a password set by recovery does not allow signing in and the activation link replaces it", async () => {
  const email = newEmail();
  const token = await signUp({ email, name: "Rosa" });
  expect((await post("/api/auth/request-password-reset", { email, redirectTo: `${origin}/reset-password` })).status).toBe(200);
  const reset = new URL(await mailedLink(email, "/reset-password/")).pathname.split("/").at(-1);
  expect((await post("/api/auth/reset-password", { token: reset, newPassword: oldPassword })).status).toBe(200);
  expect(await signIn(email, oldPassword)).toBe(403);
  expect((await activate(token)).body).toEqual({ status: "activated" });
  expect(await signIn(email, password)).toBe(200);
  expect(await signIn(email, oldPassword)).toBe(401);
  expect((await userOf(email)).accounts).toHaveLength(1);
});

test("an account verified by the registration email activates with its store", async () => {
  const email = newEmail();
  const storeName = newStoreName();
  await register(email, "Rosa");
  const verification = await mailedLink(email, "/api/auth/verify-email");
  const token = await signUp({ email, storeName });
  const verified = new URL(verification);
  await fetch(`${base}${verified.pathname}${verified.search}`, { redirect: "manual" });
  expect(await userOf(email)).toMatchObject({ emailVerified: true, accounts: [] });
  expect(await link(token)).toMatchObject({ state: "usable" });
  expect((await activate(token)).body).toEqual({ status: "activated" });
  expect(await storesNamed(storeName)).toHaveLength(1);
});

test("activating replaces the session of another account in that browser", async () => {
  const carla = newEmail();
  await register(carla, "Carla");
  await systemPrisma.user.update({ where: { email: carla }, data: { emailVerified: true } });
  const login = await post("/api/auth/sign-in/email", { email: carla, password: oldPassword });
  const carlaCookie = login.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const email = newEmail();
  const answer = await activate(await signUp({ email, name: "Rosa" }), {}, { cookie: carlaCookie });
  expect(answer.body).toEqual({ status: "activated" });
  expect(await sessionOf(answer.cookie)).toMatchObject({ user: { email } });
});

test("a link sent before changing the key still activates", async () => {
  const email = newEmail();
  const token = await signUp({ email, name: "Rosa" }, "a-previous-test-only-signup-key-of-32-characters");
  expect((await activate(token)).body).toEqual({ status: "activated" });
});

test("a name typed on the activation page is the one the account shows", async () => {
  const email = newEmail();
  const token = await signUp({ email });
  expect(await link(token)).toMatchObject({ needsName: true });
  const answer = await activate(token, { name: "  Rosa Díaz " });
  expect(await sessionOf(answer.cookie)).toMatchObject({ user: { name: "Rosa Díaz" } });
});

test("no answer or log of a link check or an activation contains the token, the password, the email or the name", async () => {
  const email = newEmail();
  const token = await signUp({ email, storeName: newStoreName() });
  const spies = (["info", "warn", "error"] as const).map((level) => vi.spyOn(log, level));
  const answers = [await link("nonsense"), await activate(token, { password: "short", name: " " }), await activate(token, { name: "Rosa Díaz" }), await activate(token, { name: "Rosa Díaz" })];
  const checked = await link(token);
  const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
  spies.forEach((spy) => spy.mockRestore());
  const [signupId, secret] = token.split(".");
  expect(logged).toContain("account_activated");
  expect(checked).toEqual({ state: "active" });
  // The session cookie is not part of the answer's body.
  const bodies = JSON.stringify(answers.map((answer) => "body" in answer ? answer.body : answer));
  for (const private_ of [email, password, "Rosa", "Kira", "activate-account", signupId, secret]) {
    expect(logged).not.toContain(private_);
    expect(bodies).not.toContain(private_);
  }
});
