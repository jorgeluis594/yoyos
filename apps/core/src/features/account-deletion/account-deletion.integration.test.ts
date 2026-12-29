import { randomUUID } from "node:crypto";
import { request } from "node:http";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { CompanyId, UserId } from "@shared/identity";
import { app } from "@core/src/app";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { createTestCompany, deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { userRepository } from "@core/src/features/users/infrastructure/user-repository";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Test server did not bind");
const port = address.port;
const base = `http://127.0.0.1:${port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const password = "test-password-123";
const companies: CompanyId[] = [];
const people: string[] = [];
const clients: string[] = [];

const call = (path: string, cookie: string, body?: unknown, method = body === undefined ? "GET" : "POST") => fetch(`${base}${path}`, {
  method, headers: { origin, cookie, ...body === undefined ? {} : { "content-type": "application/json" } }, ...body === undefined ? {} : { body: JSON.stringify(body) } });
const answer = async (response: Response) => [response.status, (await response.json()).code];
const inTenant = <T>(companyId: CompanyId, work: () => PromiseLike<T>) => withTenantIsolation(companyId, async () => await work());

type Person = Readonly<{ userId: UserId; name: string; email: string; cookie: string }>;

const signIn = (email: string) => call("/api/auth/sign-in/email", "", { email, password });

async function account(name: string, email = `gone-${randomUUID()}@example.test`): Promise<Person> {
  const fullName = `${name} ${randomUUID()}`;
  expect((await call("/api/auth/sign-up/email", "", { name: fullName, email, password })).status).toBe(200);
  const { id } = await systemPrisma.user.update({ where: { email }, data: { emailVerified: true } });
  people.push(id);
  const login = await signIn(email);
  return { userId: id as UserId, name: fullName, email, cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

async function company(name = "Kira Store"): Promise<CompanyId> {
  const id = randomUUID() as CompanyId;
  companies.push(id);
  await inTenant(id, async () => { await createTestCompany({ data: { id, name, country: "PE" } }); return null; });
  return id;
}

async function member(companyId: CompanyId, name: string, companyRole: "admin" | "seller", companyAccessActive = true): Promise<Person> {
  const person = await account(name);
  await systemPrisma.user.update({ where: { id: person.userId }, data: { companyId, companyRole, companyAccessActive } });
  return person;
}

const preview = async (person: Person) => (await call("/api/account-deletion", person.cookie)).json();
const remove = (person: Person, scope: string, secret = password) => call("/api/account-deletion", person.cookie, { password: secret, scope });
const exists = async (userId: string) => (await call("/api/account-deletion/check", "", { userId })).json();
const row = (person: Person) => systemPrisma.user.findUnique({ where: { id: person.userId } });
const connect = (companyId: CompanyId, person: Person, oauthClientId = `deletion-${randomUUID()}`) => inTenant(companyId, () => prisma.assistantConnection.create({ data: {
  id: randomUUID(), companyId, authorizedByUserId: person.userId, oauthClientId, returnKind: "this_device", scopes: ["orders:read"], authorizedAt: new Date() } }));

async function admin<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: process.env.MIGRATION_TEST_DATABASE_URL });
  await client.connect();
  try { return await work(client); } finally { await client.end(); }
}

/** Every table of the database holding the text in any column, read past row level security. */
const tablesHolding = (text: string) => admin(async (client) => {
  const { rows } = await client.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename");
  const found: string[] = [];
  for (const { tablename } of rows) {
    const held = await client.query(`SELECT 1 FROM "${tablename}" t WHERE strpos(t::text, $1) > 0 LIMIT 1`, [text]);
    if (held.rowCount) found.push(tablename);
  }
  return found;
});

/** A request that reaches the app as a store's own host, which `fetch` cannot set. */
const statusOnHost = (host: string, path: string) => new Promise<number>((resolve, reject) => {
  request({ host: "127.0.0.1", port, path, headers: { host } }, (response) => { response.resume(); resolve(response.statusCode ?? 0); }).on("error", reject).end();
});

async function stockedOrder(companyId: CompanyId, seller: Person) {
  const productId = randomUUID();
  const variantId = randomUUID();
  await inTenant(companyId, () => seedProduct({ id: productId, name: "Polo", qrCode: productId, variants: [{ id: variantId, sku: `POLO-${variantId}`, salePrice: 40, qrCode: variantId, stock: 5n }] }));
  const orderId = randomUUID();
  expect((await call("/api/orders", seller.cookie, { id: orderId, items: [{ variantId, quantity: 2 }] })).status).toBe(201);
  return { orderId, variantId };
}
const orderAndStock = (companyId: CompanyId, orderId: string, variantId: string) => inTenant(companyId, async () => ({
  order: await prisma.order.findFirstOrThrow({ where: { id: orderId }, select: { total: true, itemsTotal: true, sellerId: true } }),
  stock: (await prisma.warehouseStock.findMany({ where: { variantId }, select: { quantity: true } })).map((entry) => entry.quantity),
  movements: await prisma.stockMovement.count({ where: { variantId } }),
}));

beforeAll(() => { expect(process.env.MIGRATION_TEST_DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy(); });

afterAll(async () => {
  for (const id of companies) await inTenant(id, async () => {
    await prisma.teamInvitation.deleteMany();
    await prisma.assistantConnection.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.customer.deleteMany();
    await deleteSeededProducts();
    return null;
  });
  await systemPrisma.oauthClient.deleteMany({ where: { id: { in: clients } } });
  await systemPrisma.user.deleteMany({ where: { id: { in: people } } });
  for (const id of companies) await inTenant(id, async () => {
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    return prisma.company.delete({ where: { id } });
  });
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("a seller who deletes their account loses the session and the store keeps orders, totals and stock", async () => {
  const id = await company();
  await member(id, "Rosa", "admin");
  const luis = await member(id, "Luis", "seller");
  const { orderId, variantId } = await stockedOrder(id, luis);
  const before = await orderAndStock(id, orderId, variantId);
  expect(await preview(luis)).toEqual({ scope: "membership", email: luis.email, companyName: "Kira Store", otherAdministrator: false, attendsChats: true, readsPayments: false, assistants: false });
  const response = await remove(luis, "membership");
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("set-cookie")).toContain("better-auth.session_token=;");
  expect(await response.json()).toEqual({ deleted: "membership" });
  expect(await answer(await call("/api/me", luis.cookie))).toEqual([401, "UNAUTHENTICATED"]);
  expect((await signIn(luis.email)).status).toBe(401);
  expect(await orderAndStock(id, orderId, variantId)).toEqual(before);
  expect(await row(luis)).toMatchObject({ name: "", email: expect.stringMatching(/^deleted-[0-9a-f-]{36}@deleted\.invalid$/), image: null, companyId: id, companyRole: "seller", companyAccessActive: false, deletedAt: expect.any(Date) });
  expect((await userRepository.findUser(luis.userId))).toEqual({ success: true, data: null });
  expect(await userRepository.isCompanyUser(luis.userId, id)).toEqual({ success: true, data: false });
});

test("no table keeps the name or email of a deleted person", async () => {
  const id = await company();
  const rosa = await member(id, "Rosa", "admin");
  const luis = await member(id, "Luis", "seller");
  await connect(id, luis);
  // A reset the person asked for and never used, and another business's invitation to their address, which stays.
  expect((await call("/api/auth/request-password-reset", "", { email: luis.email, redirectTo: "/reset-password" })).status).toBe(200);
  const other = await company("Moda Ana");
  const ana = await member(other, "Ana", "admin");
  expect((await call("/api/team/invitations", ana.cookie, { email: luis.email, role: "seller", language: "es" })).status).toBe(200);
  expect((await remove(luis, "membership")).status).toBe(200);
  expect(await tablesHolding(luis.name)).toEqual([]);
  expect(await tablesHolding(luis.email)).toEqual(["TeamInvitation"]);
  expect(await systemPrisma.verification.count({ where: { value: luis.userId } })).toBe(0);
  const team = await (await call("/api/team", rosa.cookie)).json();
  expect(team.members.map((entry: { id: string }) => entry.id)).toEqual([rosa.userId]);
});

test("the same email registers again and gets an empty account", async () => {
  const id = await company();
  await member(id, "Rosa", "admin");
  const luis = await member(id, "Luis", "seller");
  expect((await remove(luis, "membership")).status).toBe(200);
  const again = await account("Luis", luis.email);
  expect(again.userId).not.toBe(luis.userId);
  expect(await preview(again)).toEqual({ scope: "account", email: luis.email });
});

test("deleting the business ends every member's session and closes the catalog and its checkout links", async () => {
  const id = await company();
  const rosa = await member(id, "Rosa", "admin");
  const luis = await member(id, "Luis", "seller");
  const marta = await member(id, "Marta", "admin", false);
  const subdomain = `kira-${randomUUID().slice(0, 8)}`;
  await inTenant(id, () => prisma.company.update({ where: { id }, data: { catalogSubdomain: subdomain, catalogPublished: true } }));
  const host = `${subdomain}.localhost:${new URL(origin).port}`;
  const { orderId } = await stockedOrder(id, luis);
  expect((await call("/api/team/invitations", rosa.cookie, { email: `pending-${randomUUID()}@example.test`, role: "seller", language: "es" })).status).toBe(200);
  const resolve = () => systemPrisma.$queryRaw<unknown[]>`SELECT * FROM public.resolve_catalog_subdomain(${subdomain})`;
  expect(await resolve()).toHaveLength(1);
  expect(await preview(rosa)).toEqual({ scope: "company", email: rosa.email, companyName: "Kira Store", otherPeople: true, taxDocuments: { any: false, unconfirmed: 0 } });
  expect((await (await remove(rosa, "company")).json())).toEqual({ deleted: "company" });
  for (const person of [rosa, luis, marta]) {
    expect((await call("/api/me", person.cookie)).status).toBe(401);
    expect(await row(person)).toMatchObject({ name: "", deletedAt: expect.any(Date) });
  }
  expect((await account("Luis", luis.email)).userId).not.toBe(luis.userId);
  expect(await inTenant(id, () => prisma.company.findUniqueOrThrow({ where: { id }, select: { catalogPublished: true, catalogSubdomain: true, deletionRequestedAt: true } })))
    .toEqual({ catalogPublished: false, catalogSubdomain: null, deletionRequestedAt: expect.any(Date) });
  expect(await inTenant(id, () => prisma.teamInvitation.count())).toBe(0);
  expect(await resolve()).toEqual([]);
  expect(await statusOnHost(host, `/api/buyer/orders/${orderId}/payment`)).toBe(404);
});

test("an address registered beforehand never stops a deletion", async () => {
  const id = await company();
  const rosa = await member(id, "Rosa", "admin");
  // An account signup's id is lowercase, as the addresses Better Auth stores are; its own mixed-case ids would not collide.
  const sellerId = randomUUID();
  people.push(sellerId);
  await systemPrisma.user.create({ data: { id: sellerId, name: "Luis", email: `gone-${sellerId}@example.test`, emailVerified: true, companyId: id, companyRole: "seller" } });
  const taken = `deleted-${sellerId}@deleted.invalid`;
  expect((await call("/api/auth/sign-up/email", "", { name: "Someone", email: taken, password })).status).toBe(200);
  people.push((await systemPrisma.user.findUniqueOrThrow({ where: { email: taken } })).id);
  expect((await remove(rosa, "company")).status).toBe(200);
  expect((await systemPrisma.user.findUniqueOrThrow({ where: { id: sellerId } })).deletedAt).not.toBeNull();
});

test("a new customer's order in flight finishes and then the business is deleted", async () => {
  const id = await company();
  const rosa = await member(id, "Rosa", "admin");
  await inTenant(id, () => prisma.company.update({ where: { id }, data: { catalogSubdomain: `kira-${randomUUID().slice(0, 8)}`, catalogPublished: true } }));
  const deleted = await admin(async (client) => {
    // As the first order of a chat's new customer: the customer references the company before the order takes its number.
    await client.query("BEGIN");
    await client.query(`INSERT INTO "Customer" ("id", "companyId", "createdAt", "name") VALUES ($1::uuid, $2::uuid, now(), 'Ana')`, [randomUUID(), id]);
    const sent = remove(rosa, "company");
    await expect.poll(async () => (await client.query(`SELECT pg_stat_clear_snapshot(), count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%"Company"%FOR UPDATE%'`)).rows[0].waiting,
      { interval: 20, timeout: 1500 }).toBe(1);
    await client.query(`UPDATE "Company" SET "nextOrderNumber" = "nextOrderNumber" + 1 WHERE "id" = $1::uuid`, [id]);
    await client.query("COMMIT");
    return sent;
  });
  expect(deleted.status).toBe(200);
});

test("two last administrators confirming at once delete one account and refuse the other", async () => {
  const id = await company();
  const rosa = await member(id, "Rosa", "admin");
  const marta = await member(id, "Marta", "admin");
  expect(await preview(rosa)).toMatchObject({ scope: "membership", otherAdministrator: true, readsPayments: true });
  const results = await Promise.all([remove(rosa, "membership"), remove(marta, "membership")]);
  const answers = await Promise.all(results.map(async (response) => [response.status, (await response.json()).code ?? null]));
  expect(answers.sort()).toEqual([[200, null], [409, "DELETION_SCOPE_CHANGED"]]);
  expect([(await row(rosa))!.deletedAt, (await row(marta))!.deletedAt].filter(Boolean)).toHaveLength(1);
});

test("answers that the account no longer exists when it was deleted after the session check", async () => {
  const id = await company();
  await member(id, "Rosa", "admin");
  const luis = await member(id, "Luis", "seller");
  const results = await admin(async (client) => {
    // Both confirmations pass the session and the password, then wait for the company's lock.
    await client.query("BEGIN");
    await client.query(`SELECT 1 FROM "Company" WHERE "id" = $1::uuid FOR NO KEY UPDATE`, [id]);
    const sent = [remove(luis, "membership"), remove(luis, "membership")];
    await expect.poll(async () => (await client.query(`SELECT pg_stat_clear_snapshot(), count(*)::int AS waiting FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%FOR NO KEY UPDATE%'`)).rows[0].waiting,
      { interval: 20, timeout: 1500 }).toBe(2);
    await client.query("COMMIT");
    return Promise.all(sent);
  });
  const answers = await Promise.all(results.map(async (response) => [response.status, (await response.json()).code ?? null]));
  expect(answers.sort()).toEqual([[200, null], [410, "ACCOUNT_NOT_FOUND"]]);
});

test("an account without a business and a deactivated one are deleted", async () => {
  const eva = await account("Eva");
  expect(await preview(eva)).toEqual({ scope: "account", email: eva.email });
  expect(await answer(await remove(eva, "membership"))).toEqual([409, "DELETION_SCOPE_CHANGED"]);
  expect(await (await remove(eva, "account")).json()).toEqual({ deleted: "account" });
  expect(await row(eva)).toBeNull();
  expect(await tablesHolding(eva.email)).toEqual([]);

  const id = await company();
  await member(id, "Rosa", "admin");
  const luis = await member(id, "Luis", "seller", false);
  expect(await preview(luis)).toEqual({ scope: "membership", email: luis.email, companyName: "Kira Store", otherAdministrator: false, attendsChats: false, readsPayments: false, assistants: false });
  expect((await remove(luis, "membership")).status).toBe(200);
  expect((await row(luis))!.deletedAt).not.toBeNull();
});

test("an assistant connection of a deleted person stops working", async () => {
  const id = await company();
  const rosa = await member(id, "Rosa", "admin");
  const marta = await member(id, "Marta", "admin");
  await connect(id, rosa);
  await connect(id, marta);
  expect(await preview(marta)).toMatchObject({ assistants: true });
  expect((await remove(marta, "membership")).status).toBe(200);
  expect((await inTenant(id, () => prisma.assistantConnection.findMany())).map((entry) => entry.authorizedByUserId)).toEqual([rosa.userId]);
});

test("an assistant registration used by two people survives the deletion of one", async () => {
  const eva = await account("Eva");
  const ana = await account("Ana");
  const clientId = `deletion-${randomUUID()}`;
  clients.push(clientId);
  await systemPrisma.oauthClient.create({ data: { id: clientId, clientId, userId: eva.userId, scopes: [], redirectUris: [], contacts: [], postLogoutRedirectUris: [], grantTypes: [], responseTypes: [] } });
  await systemPrisma.oauthConsent.createMany({ data: [eva, ana].map((person) => ({ id: randomUUID(), clientId, userId: person.userId, scopes: [], resources: [], requestedUserInfoClaims: [] })) });
  expect((await remove(eva, "account")).status).toBe(200);
  expect(await systemPrisma.oauthClient.findUnique({ where: { id: clientId }, select: { userId: true } })).toEqual({ userId: null });
  expect((await systemPrisma.oauthConsent.findMany({ where: { clientId } })).map((consent) => consent.userId)).toEqual([ana.userId]);
});

test("the deletion check answers by id and never by email", async () => {
  const eva = await account("Eva");
  expect(await exists(eva.userId)).toEqual({ exists: true });
  expect(await exists(eva.email)).toEqual({ exists: false });
  expect((await remove(eva, "account")).status).toBe(200);
  expect(await exists(eva.userId)).toEqual({ exists: false });
  const id = await company();
  await member(id, "Rosa", "admin");
  const luis = await member(id, "Luis", "seller");
  expect((await remove(luis, "membership")).status).toBe(200);
  expect(await exists(luis.userId)).toEqual({ exists: false });
  for (const body of [{}, { userId: "" }, { userId: "a\u0000b" }])
    expect(await answer(await call("/api/account-deletion/check", "", body))).toEqual([400, "INVALID_INPUT"]);
});

test("without a session nobody previews or deletes an account", async () => {
  expect(await answer(await call("/api/account-deletion", ""))).toEqual([401, "UNAUTHENTICATED"]);
  expect(await answer(await call("/api/account-deletion", "", { password, scope: "account" }))).toEqual([401, "UNAUTHENTICATED"]);
  const eva = await account("Eva");
  expect(await answer(await call("/api/account-deletion", eva.cookie, { scope: "account" }))).toEqual([400, "INVALID_INPUT"]);
  await systemPrisma.user.update({ where: { id: eva.userId }, data: { emailVerified: false } });
  expect(await answer(await call("/api/account-deletion", eva.cookie))).toEqual([403, "EMAIL_VERIFICATION_REQUIRED"]);
  expect(await answer(await remove(eva, "account"))).toEqual([403, "EMAIL_VERIFICATION_REQUIRED"]);
});

test("a wrong password deletes nothing and the eleventh attempt is refused", async () => {
  const eva = await account("Eva");
  for (let attempt = 0; attempt < 10; attempt++) expect(await answer(await remove(eva, "account", "wrong-password"))).toEqual([422, "PASSWORD_INCORRECT"]);
  expect(await answer(await remove(eva, "account"))).toEqual([429, "RATE_LIMITED"]);
  expect(await row(eva)).not.toBeNull();
});

test("the check is limited per client", async () => {
  const statuses: number[] = [];
  for (let attempt = 0; attempt < 31; attempt++) statuses.push((await call("/api/account-deletion/check", "", { userId: "nobody" })).status);
  expect(statuses.at(-1)).toBe(429);
});
