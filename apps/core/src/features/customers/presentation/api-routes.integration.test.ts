import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { app } from "@core/src/app";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Customers test server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const json = { origin, "content-type": "application/json" };
const password = "test-password-123";
const fixtures: { companyId: string; userId: string }[] = [];

async function seller() {
  const companyId = randomUUID();
  const email = `customers-${randomUUID()}@example.test`;
  await withTenantIsolation(companyId, async () => await prisma.company.create({ data: { id: companyId, name: "Customers", country: "PE" } }));
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: json, body: JSON.stringify({ name: "Seller", email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  fixtures.push({ companyId, userId });
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: json, body: JSON.stringify({ email, password }) });
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const customer = (data: { name?: string | null; phone?: string | null; document?: string }) => withTenantIsolation(companyId, async () => await prisma.customer.create({ data: {
    id: randomUUID(), createdAt: new Date(), name: data.name ?? null, phone: data.phone ?? null,
    documentType: data.document ? "national_id" : null, documentNumber: data.document ?? null } }));
  return { companyId, cookie, customer };
}

afterAll(async () => {
  for (const { companyId, userId } of fixtures.reverse()) {
    await withTenantIsolation(companyId, async () => { await prisma.customer.deleteMany(); });
    await systemPrisma.user.delete({ where: { id: userId } });
    await withTenantIsolation(companyId, async () => await prisma.company.delete({ where: { id: companyId } }));
  }
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

const post = (path: string, body: unknown, cookie?: string) => fetch(`${base}/api/customers/${path}`, { method: "POST", headers: { ...json, ...cookie ? { cookie } : {} }, body: JSON.stringify(body) });
const search = async (cookie: string, q: string) => (await post("search", { q }, cookie)).json();

test("POST /api/customers/search requires a seller session and never returns another company's customers", async () => {
  const a = await seller();
  const b = await seller();
  await a.customer({ name: "Carla Ríos", phone: "+51977909427", document: "45678912" });
  await b.customer({ name: "Bruno Paz", phone: "+51977111222", document: "45670000" });
  await a.customer({ name: null, phone: "+51977333444" });

  expect((await post("search", { q: "4567" })).status).toBe(401);
  for (const q of ["4567", "977", "+51977", "51977", "977 909"]) {
    const found = await search(a.cookie, q);
    expect(found.customers.map((customer: { name: string }) => customer.name), q).toEqual(["Carla Ríos"]);
  }
  expect(await search(a.cookie, "4567")).toEqual({ truncated: false, hasCustomers: true, customers: [
    { id: expect.any(String), name: "Carla Ríos", phone: "+51977909427", document: { type: "national_id", number: "45678912" }, lastBilling: null }] });
  // The «Pago favorito» only with ?include=favorite: installed mobile apps parse this answer strictly.
  expect((await (await post("search?include=favorite", { q: "4567" }, a.cookie)).json()).customers[0]).toMatchObject({ favoritePaymentMethodId: null });
  expect((await search(b.cookie, "4567")).customers.map((customer: { name: string }) => customer.name)).toEqual(["Bruno Paz"]);
  expect((await post("search", { q: "45" }, a.cookie)).status).toBe(400);
  expect((await post("search", { q: "45678912", extra: 1 }, a.cookie)).status).toBe(400);
});

test("POST /api/customers/search cuts at 20 with truncated and reports hasCustomers false when only empty contact customers exist", async () => {
  const many = await seller();
  for (let index = 0; index < 25; index += 1) await many.customer({ name: `Cliente ${index}`, phone: `+519881000${String(index).padStart(2, "0")}` });
  const cut = await search(many.cookie, "988");
  expect(cut.customers).toHaveLength(20);
  expect(cut.truncated).toBe(true);

  const empty = await seller();
  await empty.customer({ name: null });
  await empty.customer({ name: null, phone: "+51977000111" });
  expect(await search(empty.cookie, "977")).toEqual({ customers: [], truncated: false, hasCustomers: false });
  const none = await seller();
  expect(await search(none.cookie, "977")).toEqual({ customers: [], truncated: false, hasCustomers: false });
});

test("POST /api/customers/conflicts returns the owners of the phone and the document", async () => {
  const a = await seller();
  const b = await seller();
  const carla = await a.customer({ name: "Carla Ríos", phone: "+51977909427" });
  const bruno = await a.customer({ name: "Bruno Paz", document: "45678912" });
  await b.customer({ name: "Other business", phone: "+51977909428", document: "45678913" });

  expect(await (await post("conflicts", { phone: "+51977909427" }, a.cookie)).json()).toEqual({ byPhone: { id: carla.id, name: "Carla Ríos" }, byDocument: null });
  expect(await (await post("conflicts", { phone: "+51977909400", document: { type: "national_id", number: "45678912" } }, a.cookie)).json())
    .toEqual({ byPhone: null, byDocument: { id: bruno.id, name: "Bruno Paz" } });
  expect(await (await post("conflicts", { phone: "+51977909428", document: { type: "national_id", number: "45678913" } }, a.cookie)).json()).toEqual({ byPhone: null, byDocument: null });
  expect((await post("conflicts", { phone: "+51977909427" })).status).toBe(401);
  expect((await post("conflicts", { phone: "977909427" }, a.cookie)).status).toBe(400);
  expect((await post("conflicts", { phone: "+51977909427", document: { type: "national_id", number: "123" } }, a.cookie)).status).toBe(400);
});
