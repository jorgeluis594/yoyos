import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { app } from "@core/src/app";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Contact names server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const json = { origin, "content-type": "application/json" };
const fixtures: { companyId: string; userId: string }[] = [];

async function seller() {
  const companyId = randomUUID();
  const email = `contact-names-${randomUUID()}@example.test`;
  await withTenantIsolation(companyId, async () => await prisma.company.create({ data: { id: companyId, name: "Names", country: "PE" } }));
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: json, body: JSON.stringify({ name: "Seller", email, password: "test-password-123" }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  fixtures.push({ companyId, userId });
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: json, body: JSON.stringify({ email, password: "test-password-123" }) });
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const run = <T,>(work: () => Promise<T>) => withTenantIsolation(companyId, work);
  /** A contact linked to a customer with `name` (undefined: no customer, null: a customer without a name). */
  const contact = (accountId: string, lid: string, name?: string | null) => run(async () => {
    let customerId: string | null = null;
    if (name !== undefined) {
      customerId = randomUUID();
      await prisma.customer.create({ data: { id: customerId, name, createdAt: new Date() } });
    }
    await prisma.contact.create({ data: { whatsappAccountId: accountId, whatsappLid: lid, customerId } });
  });
  return { cookie, contact };
}

afterAll(async () => {
  for (const { companyId, userId } of fixtures.reverse()) {
    await withTenantIsolation(companyId, async () => {
      await prisma.contact.deleteMany();
      await prisma.customer.deleteMany();
    });
    await systemPrisma.user.delete({ where: { id: userId } });
    await withTenantIsolation(companyId, async () => await prisma.company.delete({ where: { id: companyId } }));
  }
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

const ask = (cookie: string, contacts: readonly { accountId: string; chatId: string }[]) =>
  fetch(`${base}/api/contacts/names`, { method: "POST", headers: { ...json, cookie }, body: JSON.stringify({ version: 1, contacts }) });

test("finds a contact's customer name by account and chat LID, never by number", async () => {
  const s = await seller();
  await s.contact("1@lid", "10@lid", "Lucía Paredes");
  await s.contact("1@lid", "11@lid", null);
  await s.contact("1@lid", "12@lid");
  const answer = await ask(s.cookie, [{ accountId: "1@lid", chatId: "10@lid" }, { accountId: "1@lid", chatId: "11@lid" }, { accountId: "1@lid", chatId: "12@lid" }, { accountId: "1@lid", chatId: "99@lid" }, { accountId: "2@lid", chatId: "10@lid" }]);
  expect(answer.status).toBe(200);
  expect(answer.headers.get("cache-control")).toBe("no-store");
  const body = await answer.json() as { contacts: { accountId: string; chatId: string; customerName: string | null }[] };
  expect(body.contacts).toHaveLength(3);
  expect(body.contacts).toEqual(expect.arrayContaining([
    { accountId: "1@lid", chatId: "10@lid", customerName: "Lucía Paredes" },
    { accountId: "1@lid", chatId: "11@lid", customerName: null },
    { accountId: "1@lid", chatId: "12@lid", customerName: null },
  ]));
});

test("never returns another company's contact names", async () => {
  const [a, b] = [await seller(), await seller()];
  await a.contact("1@lid", "10@lid", "Lucía Paredes");
  const identity = [{ accountId: "1@lid", chatId: "10@lid" }];
  expect(((await (await ask(a.cookie, identity)).json()) as { contacts: unknown[] }).contacts).toHaveLength(1);
  expect(await (await ask(b.cookie, identity)).json()).toEqual({ version: 1, contacts: [] });
});

test("POST /api/contacts/names answers 401 without a session", async () => {
  expect((await ask("", [{ accountId: "1@lid", chatId: "10@lid" }])).status).toBe(401);
});

test("POST /api/contacts/names refuses malformed bodies", async () => {
  const s = await seller();
  expect((await ask(s.cookie, [])).status).toBe(400);
  expect((await ask(s.cookie, Array.from({ length: 501 }, (_, index) => ({ accountId: "1@lid", chatId: `${index + 1}@lid` })))).status).toBe(400);
  const broken = await fetch(`${base}/api/contacts/names`, { method: "POST", headers: { ...json, cookie: s.cookie }, body: "{" });
  expect(broken.status).toBe(400);
});
