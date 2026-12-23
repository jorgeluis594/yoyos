import { randomUUID } from "node:crypto";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { app } from "@core/src/app";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Wallet payment server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const fixtures: { companyId: string; userId: string }[] = [];
const password = "test-password-123";
const json = { origin, "content-type": "application/json" };

async function seller(country = "PE") {
  const companyId = randomUUID();
  const email = `wallet-payment-${randomUUID()}@example.test`;
  await withTenantIsolation(companyId, async () => await prisma.company.create({ data: { id: companyId, name: "Wallet", country } }));
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: json, body: JSON.stringify({ name: "Seller", email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  fixtures.push({ companyId, userId });
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: json, body: JSON.stringify({ email, password }) });
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Wallet payment test session missing");
  return { companyId, cookie };
}

/** Prisma queries are lazy: they must be awaited inside the tenant context. */
const inTenant = <T>(company: string, work: () => PromiseLike<T>): Promise<T> => withTenantIsolation(company, async () => await work());
const post = (cookie: string | undefined, body: unknown) => fetch(`${base}/api/wallet-payments`, { method: "POST", headers: { ...json, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
const payment = (overrides: Record<string, unknown> = {}) => ({ id: randomUUID(), provider: "yape", amount: { amount: 25, currency: "PEN" }, senderName: "Lucía Quispe",
  code: "482", occurredAt: new Date().toISOString(), ...overrides });
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => {
  for (const { companyId, userId } of fixtures.reverse()) {
    await systemPrisma.user.delete({ where: { id: userId } });
    await withTenantIsolation(companyId, async () => { await prisma.company.delete({ where: { id: companyId } }); });
  }
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("the same read payment sent twice after a lost answer creates one row", async () => {
  const user = await seller();
  const publish = vi.spyOn(applicationEventBus().provider, "publish").mockResolvedValue(ok(undefined));
  const body = payment();
  const first = await post(user.cookie, body);
  expect(first.status).toBe(201);
  const second = await post(user.cookie, body);
  expect(second.status).toBe(200);
  expect(await second.json()).toMatchObject({ id: body.id, status: "duplicate" });
  expect(await inTenant(user.companyId, () => prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "WalletPaymentEvent" WHERE "id" = ${body.id}::uuid`)).toEqual([{ n: 1n }]);
  expect(publish).toHaveBeenCalledTimes(2);
  expect(publish.mock.calls[0][0]).toBe("wallet_payment_received");
});

test("the stored sender name is not readable as text in the table", async () => {
  const user = await seller();
  vi.spyOn(applicationEventBus().provider, "publish").mockResolvedValue(ok(undefined));
  const body = payment();
  expect((await post(user.cookie, body)).status).toBe(201);
  const stored = await inTenant(user.companyId, () => prisma.$queryRaw<{ bytes: Buffer }[]>`SELECT "senderName" AS bytes FROM "WalletPaymentEvent" WHERE "id" = ${body.id}::uuid`);
  expect(stored[0].bytes.toString("latin1")).not.toContain("Quispe");
  expect(stored[0].bytes.toString("utf8")).not.toContain("Quispe");
});

test("a payment read at 9:20 and posted at 10:43 answers 200 expired and stores nothing", async () => {
  const user = await seller();
  const publish = vi.spyOn(applicationEventBus().provider, "publish").mockResolvedValue(ok(undefined));
  const body = payment({ occurredAt: new Date(Date.now() - 83 * 60_000).toISOString() });
  const response = await post(user.cookie, body);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ id: body.id, status: "expired" });
  expect(await inTenant(user.companyId, () => prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "WalletPaymentEvent"`)).toEqual([{ n: 0n }]);
  expect(publish).not.toHaveBeenCalled();
});

test("a company outside Peru gets 409 WALLET_READER_UNAVAILABLE", async () => {
  const user = await seller("CO");
  const response = await post(user.cookie, payment());
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: "WALLET_READER_UNAVAILABLE" });
});

test("an id that belongs to another company answers 409 WALLET_PAYMENT_CONFLICT", async () => {
  const [a, b] = [await seller(), await seller()];
  vi.spyOn(applicationEventBus().provider, "publish").mockResolvedValue(ok(undefined));
  const body = payment();
  expect((await post(a.cookie, body)).status).toBe(201);
  const response = await post(b.cookie, body);
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: "WALLET_PAYMENT_CONFLICT" });
});

test("answers 401 without a session and 400 for an amount with three decimals", async () => {
  expect((await post(undefined, payment())).status).toBe(401);
  const user = await seller();
  expect((await post(user.cookie, payment({ amount: { amount: 25.123, currency: "PEN" } }))).status).toBe(400);
});

test("a full ingestion logs no sender name, amount or code", async () => {
  const user = await seller();
  vi.spyOn(applicationEventBus().provider, "publish").mockResolvedValue(ok(undefined));
  const logged = [vi.spyOn(log, "info"), vi.spyOn(log, "warn"), vi.spyOn(log, "error")];
  expect((await post(user.cookie, payment({ senderName: "Zoila Marquina", amount: { amount: 31.7, currency: "PEN" }, code: "XK9042" }))).status).toBe(201);
  const text = JSON.stringify(logged.flatMap((spy) => spy.mock.calls));
  for (const secret of ["Zoila", "Marquina", "31.7", "XK9042"]) expect(text).not.toContain(secret);
});
