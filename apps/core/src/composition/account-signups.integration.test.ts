import { createHash, randomUUID } from "node:crypto";
import express from "express";
import type { Server } from "node:http";
import { afterAll, expect, test, vi } from "vitest";
import type { CompanyId } from "@shared/identity";
import { err, ok } from "@shared/functional";
import { app } from "@core/src/app";
import { systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import type { SendEmail } from "@core/src/shared/emails/application/send-email";
import { createAccountSignupRouter, type AccountSignupOptions } from "@core/src/composition/account-signups";
import { createTestCompany } from "@core/src/features/products/infrastructure/product-seed";

const key = process.env.ACCOUNT_SIGNUP_KEY ?? "";
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const mailpit = process.env.MAILPIT_URL ?? "http://127.0.0.1:8025";
const password = "test-password-123";
const emails: string[] = [];
const companies: CompanyId[] = [];
const servers: Server[] = [];

async function listen(application: express.Express): Promise<string> {
  const server = application.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind");
  return `http://127.0.0.1:${address.port}`;
}
const base = await listen(app);

/** A separate application with its own signup route, as after a restart. */
const instance = (options: Partial<AccountSignupOptions>) => listen(express().use("/api/account-signups", createAccountSignupRouter({ key, ...options })));

const transport = () => {
  const sent: Parameters<SendEmail>[0][] = [];
  const send: SendEmail = async (message) => { sent.push(message); return ok({ emailId: randomUUID() }); };
  return { sent, send };
};

function newEmail(): string {
  const email = `signup-${randomUUID()}@example.test`;
  emails.push(email);
  return email;
}

async function post(body: unknown, { at = base, authorization = `Bearer ${key}` as string | null, raw }: { at?: string; authorization?: string | null; raw?: string } = {}) {
  const response = await fetch(`${at}/api/account-signups`, { method: "POST",
    headers: { "content-type": "application/json", ...authorization === null ? {} : { authorization } }, body: raw ?? JSON.stringify(body) });
  return { status: response.status, body: await response.json(), cache: response.headers.get("cache-control"), cookie: response.headers.get("set-cookie") };
}

const userOf = (email: string) => systemPrisma.user.findUnique({ where: { email }, include: { accounts: true, accountSignup: true, sessions: true } });
const tokenOf = (text: string) => /\/activate-account\?token=([0-9a-f-]{36}\.[A-Za-z0-9_-]{43})/.exec(text)?.[1] ?? "";
const hashOf = (token: string) => createHash("sha256").update(token.split(".")[1] ?? "").digest("hex");

async function received(email: string) {
  const found = await (await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
  return Promise.all((found.messages as { ID: string }[]).map(async ({ ID }) => await (await fetch(`${mailpit}/api/v1/message/${ID}`)).json() as { Subject: string; Text: string; HTML: string }));
}

/** An account created by the public registration, with its password. */
async function register(email: string, name: string) {
  const response = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ name, email, password }) });
  expect(response.status).toBe(200);
}

/** Days far ahead, so no other request of the suite counts on them or deletes them. */
async function ownDay(year: number) {
  const at = new Date(`${year}-03-10T17:00:00Z`);
  await systemPrisma.accountSignupDay.deleteMany({ where: { day: { gte: new Date(`${year}-01-01`), lte: new Date(`${year}-12-31`) } } });
  return at;
}

afterAll(async () => {
  await systemPrisma.user.deleteMany({ where: { email: { in: emails } } });
  for (const id of companies) await withTenantIsolation(id, async () => await systemPrisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.company_id', ${id}, true)`;
    await tx.branch.deleteMany({ where: { companyId: id } });
    await tx.warehouse.deleteMany({ where: { companyId: id } });
    await tx.company.delete({ where: { id } });
  }));
  await systemPrisma.accountSignupDay.deleteMany({ where: { day: { gte: new Date("2900-01-01") } } });
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
});

test("a signup creates an unverified account and sends exactly one email, the activation one", async () => {
  const email = newEmail();
  expect(await post({ email, name: "Rosa Díaz", storeName: "Kira Store" })).toMatchObject({ status: 200, body: { status: "email_sent" }, cache: "no-store", cookie: null });
  const user = await userOf(email);
  expect(user).toMatchObject({ name: "Rosa Díaz", emailVerified: false, companyId: null, accounts: [], sessions: [], accountSignup: { storeName: "Kira Store" } });
  const messages = await received(email);
  expect(messages).toHaveLength(1);
  expect(messages[0].Subject).toBe("Activa tu cuenta de Yoyos y elige tu contraseña");
  expect(messages[0].Text).toContain(`${origin}/activate-account?token=`);
  expect(`${messages[0].Text}${messages[0].HTML}`).not.toMatch(/Rosa Díaz|Kira Store/);
  const token = tokenOf(messages[0].Text);
  expect(token.split(".")[0]).toBe(user?.accountSignup?.id);
  expect(user?.accountSignup?.secretHash).toBe(hashOf(token));

  const before = Date.now();
  expect((await post({ email })).body).toEqual({ status: "email_sent" });
  const again = await userOf(email);
  expect(again).toMatchObject({ id: user?.id, name: "Rosa Díaz", accountSignup: { id: user?.accountSignup?.id, storeName: "Kira Store" } });
  expect(again?.accountSignup?.secretHash).not.toBe(user?.accountSignup?.secretHash);
  const lasts = (again?.accountSignup?.expiresAt.getTime() ?? 0) - before;
  expect(lasts).toBeGreaterThan(3 * 86_400_000 - 60_000);
  expect(lasts).toBeLessThan(3 * 86_400_000 + 60_000);
  expect(await systemPrisma.accountSignup.count({ where: { userId: user?.id } })).toBe(1);
});

test("missing, wrong and unconfigured keys get the same refusal for an existing and an unknown email, also with malformed JSON", async () => {
  const existing = newEmail();
  await register(existing, "Rosa");
  const off = await instance({ key: "" });
  const unknown = newEmail();
  const answers = [];
  for (const options of [{ authorization: null }, { authorization: "Bearer wrong-key-wrong-key-wrong-key-wrong" }, { authorization: key }, { at: off }, { at: off, authorization: "Bearer " }])
    for (const email of [existing, unknown]) {
      answers.push(await post({ email }, options));
      answers.push(await post(undefined, { ...options, raw: "{" }));
    }
  for (const answer of answers) expect(answer).toEqual({ status: 401, body: { code: "UNAUTHENTICATED", error: "Unauthorized" }, cache: "no-store", cookie: null });
  expect(await userOf(unknown)).toBeNull();
  expect((await userOf(existing))?.accounts).toHaveLength(1);
});

test("a signup names the invalid field and creates nothing", async () => {
  const email = newEmail();
  const invalid: readonly [Record<string, unknown>, string][] = [
    [{ email: "no-es-un-correo" }, "email"], [{}, "email"], [{ email, name: "" }, "name"], [{ email, name: null }, "name"],
    [{ email, storeName: "   " }, "storeName"], [{ email, storeName: "a".repeat(121) }, "storeName"], [{ email, store: "Kira" }, "store"],
    [{ email, name: "Rosa\u0000" }, "name"], [{ email, storeName: "Kira\u0000Store" }, "storeName"],
  ];
  for (const [body, field] of invalid) expect(await post(body)).toMatchObject({ status: 400, body: { code: "INVALID_INPUT", issues: [{ field }] } });
  expect(await post(undefined, { raw: "{" })).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  expect(await post({ email, name: "a".repeat(110_000) })).toMatchObject({ status: 413, body: { code: "PAYLOAD_TOO_LARGE" } });
  expect(await userOf(email)).toBeNull();
});

test("a signup accepts spaces and capitals around the email", async () => {
  const email = newEmail();
  expect((await post({ email: `  ${email.toUpperCase()}  ` })).body).toEqual({ status: "email_sent" });
  expect(await userOf(email)).toMatchObject({ name: "", accountSignup: { storeName: null } });
});

test("a signup over an unverified account discards its password and replaces its name", async () => {
  const email = newEmail();
  await register(email, "Otro nombre");
  expect((await userOf(email))?.accounts).toHaveLength(1);
  expect((await post({ email, name: "Rosa Díaz" })).body).toEqual({ status: "email_sent" });
  expect(await userOf(email)).toMatchObject({ name: "Rosa Díaz", emailVerified: false, accounts: [] });
});

test("a signup over a verified account changes neither password, sessions nor store and sends nothing", async () => {
  const email = newEmail();
  await register(email, "Rosa");
  const companyId = randomUUID() as CompanyId;
  companies.push(companyId);
  await withTenantIsolation(companyId, async () => await createTestCompany({ data: { id: companyId, name: "Kira Store", country: "PE" } }));
  await systemPrisma.user.update({ where: { email }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
  expect(login.status).toBe(200);
  const before = await userOf(email);
  const mails = (await received(email)).length;
  expect((await post({ email, name: "Intruso", storeName: "Otra" })).body).toEqual({ status: "account_exists" });
  expect(await userOf(email)).toEqual(before);
  expect((await received(email)).length).toBe(mails);
});

test("a signup whose email fails or takes too long answers email_not_sent and repeating sends it", async () => {
  for (const send of [async () => err({ code: "EMAIL_SEND_FAILED" as const, message: "down" }), () => new Promise<never>(() => {})] satisfies SendEmail[]) {
    const email = newEmail();
    const at = await instance({ sendEmail: send, emailTimeoutMs: 50 });
    expect(await post({ email }, { at })).toMatchObject({ status: 200, body: { status: "email_not_sent" } });
    const first = await userOf(email);
    expect(first?.accountSignup).not.toBeNull();
    expect((await post({ email })).body).toEqual({ status: "email_sent" });
    expect((await userOf(email))?.id).toBe(first?.id);
    expect(await received(email)).toHaveLength(1);
  }
});

test("the slot after the limit is refused, also with simultaneous requests, and the next day starts again", async () => {
  let now = await ownDay(2901);
  const mail = transport();
  const at = await instance({ dailyLimit: 50, clock: () => now, sendEmail: mail.send });
  const addresses = Array.from({ length: 53 }, newEmail);
  const signUp = async (email: string) => (await post({ email }, { at })).status;
  const statuses: number[] = [];
  for (const email of addresses.slice(0, 46)) statuses.push(await signUp(email));
  // Seven at once for the four slots left.
  statuses.push(...await Promise.all(addresses.slice(46).map(signUp)));
  expect(statuses.filter((status) => status === 200)).toHaveLength(50);
  expect(statuses.filter((status) => status === 429)).toHaveLength(3);
  expect(mail.sent).toHaveLength(50);
  expect(await systemPrisma.user.count({ where: { email: { in: addresses } } })).toBe(50);
  const late = newEmail();
  expect(await post({ email: late }, { at })).toMatchObject({ status: 429, body: { code: "RATE_LIMITED" } });
  expect(await userOf(late)).toBeNull();
  now = new Date(now.getTime() + 86_400_000);
  expect((await post({ email: late }, { at })).status).toBe(200);
});

test("the count of the day is kept by a new instance of the application", async () => {
  const now = await ownDay(2902);
  const options = { dailyLimit: 1, clock: () => now, sendEmail: transport().send };
  expect((await post({ email: newEmail() }, { at: await instance(options) })).status).toBe(200);
  expect((await post({ email: newEmail() }, { at: await instance(options) })).status).toBe(429);
});

test("two simultaneous signups of one email leave one account and one valid link", async () => {
  const email = newEmail();
  const mail = transport();
  const at = await instance({ sendEmail: mail.send });
  const answers = await Promise.all([post({ email }, { at }), post({ email }, { at })]);
  expect(answers.map(({ body }) => body)).toEqual([{ status: "email_sent" }, { status: "email_sent" }]);
  expect(await systemPrisma.user.count({ where: { email } })).toBe(1);
  const user = await userOf(email);
  const valid = mail.sent.filter(({ text }) => hashOf(tokenOf(text)) === user?.accountSignup?.secretHash);
  expect(mail.sent).toHaveLength(2);
  expect(valid).toHaveLength(1);
});

test("no answer or log of a signup contains the link, the email or the names", async () => {
  const spies = (["info", "warn", "error"] as const).map((level) => vi.spyOn(log, level));
  const email = newEmail();
  const mail = transport();
  const failing = await instance({ sendEmail: async (message) => { await mail.send(message); return err({ code: "EMAIL_SEND_FAILED", message: "down" }); } });
  const input = { email, name: "Rosa Díaz", storeName: "Kira Store" };
  const answers = [await post(input, { at: failing }), await post(input), await post(input, { authorization: "Bearer wrong" }), await post({ ...input, extra: 1 })];
  const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
  spies.forEach((spy) => spy.mockRestore());
  const token = tokenOf(mail.sent[0].text);
  const [signupId, secret] = token.split(".");
  expect(logged).toContain("account_signup_completed");
  expect(logged).toContain("email_account_activation_failed");
  for (const private_ of [email, "Rosa", "Kira", "activate-account", signupId, secret, hashOf(token), key]) {
    expect(logged).not.toContain(private_);
    expect(JSON.stringify(answers)).not.toContain(private_);
  }
});

test("a changed key refuses the previous one", async () => {
  const changed = "another-test-only-signup-key-of-32-characters";
  const at = await instance({ key: changed, sendEmail: transport().send });
  const email = newEmail();
  expect((await post({ email }, { at })).status).toBe(401);
  expect((await post({ email }, { at, authorization: `Bearer ${changed}` })).status).toBe(200);
});
