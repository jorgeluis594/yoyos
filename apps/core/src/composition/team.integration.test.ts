import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { CompanyId, UserId } from "@shared/identity";
import { app } from "@core/src/app";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { companyTeam } from "@core/src/features/team/composition";
import { createTestCompany, deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { userRepository } from "@core/src/features/users/infrastructure/user-repository";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Test server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const mailpit = process.env.MAILPIT_URL ?? "http://127.0.0.1:8025";
const password = "test-password-123";
const companies: CompanyId[] = [];
const people: string[] = [];

const call = (path: string, cookie: string, body?: unknown, method = body === undefined ? "GET" : "POST") => fetch(`${base}${path}`, {
  method, headers: { origin, cookie, ...body === undefined ? {} : { "content-type": "application/json" } }, ...body === undefined ? {} : { body: JSON.stringify(body) } });
const answer = async (response: Response) => [response.status, (await response.json()).code];
const inTenant = <T>(companyId: CompanyId, work: () => PromiseLike<T>) => withTenantIsolation(companyId, async () => await work());

type Person = Readonly<{ userId: UserId; email: string; cookie: string }>;

async function account(name: string, { verified = true, email = `team-${randomUUID()}@example.test` } = {}): Promise<Person> {
  expect((await call("/api/auth/sign-up/email", "", { name, email, password })).status).toBe(200);
  const { id } = await systemPrisma.user.update({ where: { email: email.toLowerCase() }, data: { emailVerified: true } });
  people.push(id);
  const login = await call("/api/auth/sign-in/email", "", { email, password });
  // Signed in while verified, then unverified: an account cannot sign in before verifying.
  if (!verified) await systemPrisma.user.update({ where: { id }, data: { emailVerified: false } });
  return { userId: id as UserId, email: email.toLowerCase(), cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

async function company(name: string): Promise<CompanyId> {
  const id = randomUUID() as CompanyId;
  companies.push(id);
  await inTenant(id, async () => { await createTestCompany({ data: { id, name, country: "PE" } }); return null; });
  return id;
}

async function member(companyId: CompanyId, name: string, companyRole: "admin" | "seller"): Promise<Person> {
  const person = await account(name);
  await systemPrisma.user.update({ where: { id: person.userId }, data: { companyId, companyRole } });
  return person;
}

/** A business with its two administrators, fresh for each test. */
async function store() {
  const id = await company("Kira Store");
  const rosa = await member(id, "Rosa", "admin");
  const luis = await member(id, "Luis", "admin");
  return { id, rosa, luis };
}

const invite = (admin: Person, email: string, role: "admin" | "seller" = "seller") => call("/api/team/invitations", admin.cookie, { email, role, language: "es" });
const invitationsOf = (companyId: CompanyId) => inTenant(companyId, () => prisma.teamInvitation.findMany({ orderBy: { email: "asc" } }));
const mine = async (person: Person) => (await call("/api/invitations", person.cookie)).json();
const join = (person: Person, companyId: CompanyId) => call("/api/invitations/join", person.cookie, { companyId });
const userRow = (person: Person) => systemPrisma.user.findUniqueOrThrow({ where: { id: person.userId }, select: { companyId: true, companyRole: true, companyAccessActive: true } });
const connect = (companyId: CompanyId, person: Person) => inTenant(companyId, () => prisma.assistantConnection.create({ data: {
  id: randomUUID(), companyId, authorizedByUserId: person.userId, oauthClientId: `team-${randomUUID()}`, returnKind: "this_device", scopes: ["orders:read"], authorizedAt: new Date() } }));
const connectedAccounts = async (companyId: CompanyId) => (await inTenant(companyId, () => prisma.assistantConnection.findMany())).map((row) => row.authorizedByUserId);

async function emailTo(email: string): Promise<string> {
  const found = await (await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
  const message = await (await fetch(`${mailpit}/api/v1/message/${found.messages[0].ID}`)).json();
  return `${message.Subject}\n${message.Text}`;
}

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
  await systemPrisma.user.deleteMany({ where: { id: { in: people } } });
  for (const id of companies) await inTenant(id, async () => {
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    return prisma.company.delete({ where: { id } });
  });
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

beforeAll(() => { expect(process.env.EMAIL_TRANSPORT).toBe("smtp"); });

test("an invited account joins with its role and the email says how", async () => {
  const { id, rosa } = await store();
  const ana = await account("Ana Pérez");
  const invited = await invite(rosa, ana.email);
  expect(invited.status).toBe(200);
  expect(await invited.json()).toMatchObject({ status: "invited", emailSent: true, invitation: { email: ana.email, role: "seller" } });
  const email = await emailTo(ana.email);
  expect(email).toContain("Kira Store te invitó a Yoyos");
  expect(email).toContain(`Entra con ${ana.email}`);
  expect(email).toContain("/invitations");
  expect(await mine(ana)).toEqual({ email: ana.email, currentCompanyName: null, invitations: [{ companyId: id, companyName: "Kira Store", role: "seller" }] });
  const joined = await join(ana, id);
  expect(await joined.json()).toEqual({ joined: true });
  expect(await userRow(ana)).toEqual({ companyId: id, companyRole: "seller", companyAccessActive: true });
  const team = await (await call("/api/team", rosa.cookie)).json();
  expect(team.members.map((entry: { name: string }) => entry.name)).toEqual(["Ana Pérez", "Luis", "Rosa"]);
  expect(team.members.find((entry: { name: string }) => entry.name === "Rosa")).toMatchObject({ isSelf: true, hasAssistants: false });
  expect(team.invitations).toEqual([]);
  expect(team.paymentReaderOffered).toBe(true);
});

test("inviting the same email again replaces role and expiry", async () => {
  const { id, rosa } = await store();
  const email = `ana-${randomUUID()}@gmail.com`;
  expect((await invite(rosa, email)).status).toBe(200);
  const [first] = await invitationsOf(id);
  await inTenant(id, () => prisma.teamInvitation.update({ where: { id: first!.id }, data: { expiresAt: new Date("2026-01-01T00:00:00Z") } }));
  expect((await invite(rosa, `  ${email.toUpperCase()} `, "admin")).status).toBe(200);
  const rows = await invitationsOf(id);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ id: first!.id, email, role: "admin" });
  expect(rows[0]!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 24 * 60 * 60 * 1000);
  expect(await answer(await invite(rosa, "not-an-email"))).toEqual([400, "INVALID_INPUT"]);
  expect(await (await invite(rosa, rosa.email.toUpperCase())).json()).toMatchObject({ status: "already_in_team", member: { name: "Rosa" } });
});

test("the invitation 21 of a day is refused and creates no row", async () => {
  const { id, rosa } = await store();
  const email = `again-${randomUUID()}@example.test`;
  for (let sent = 0; sent < 20; sent++) expect((await invite(rosa, email)).status).toBe(200);
  expect(await answer(await invite(rosa, `one-more-${randomUUID()}@example.test`))).toEqual([429, "INVITATION_LIMIT_REACHED"]);
  const [row] = await invitationsOf(id);
  expect(await answer(await call(`/api/team/invitations/${row!.id}/resend`, rosa.cookie, { language: "es" }))).toEqual([429, "INVITATION_LIMIT_REACHED"]);
  expect((await invitationsOf(id)).map((entry) => entry.email)).toEqual([email]);
});

test("an expired invitation cannot be accepted until it is resent", async () => {
  const { id, rosa } = await store();
  const ana = await account("Ana");
  await invite(rosa, ana.email);
  await inTenant(id, () => prisma.teamInvitation.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } }));
  expect((await mine(ana)).invitations).toEqual([]);
  expect(await answer(await join(ana, id))).toEqual([409, "INVITATION_UNAVAILABLE"]);
  const [listed] = (await (await call("/api/team", rosa.cookie)).json()).invitations;
  expect(listed).toMatchObject({ email: ana.email, expired: true });
  expect((await call(`/api/team/invitations/${listed.id}/resend`, rosa.cookie, { language: "pt" })).status).toBe(200);
  expect((await join(ana, id)).status).toBe(200);
});

test("a cancelled invitation cannot be accepted", async () => {
  const { id, rosa } = await store();
  const ana = await account("Ana");
  await invite(rosa, ana.email);
  const [row] = await invitationsOf(id);
  expect((await call(`/api/team/invitations/${row!.id}`, rosa.cookie, undefined, "DELETE")).status).toBe(204);
  expect((await call(`/api/team/invitations/${row!.id}`, rosa.cookie, undefined, "DELETE")).status).toBe(204);
  expect(await answer(await join(ana, id))).toEqual([409, "INVITATION_UNAVAILABLE"]);
  expect(await answer(await call(`/api/team/invitations/${row!.id}/resend`, rosa.cookie, { language: "es" }))).toEqual([404, "INVITATION_NOT_FOUND"]);
  expect((await userRow(ana)).companyId).toBeNull();
});

test("joining twice joins once", async () => {
  const { id, rosa } = await store();
  const ana = await account("Ana");
  await invite(rosa, ana.email);
  const answers = await Promise.all([join(ana, id), join(ana, id)]);
  expect(answers.map((response) => response.status)).toEqual([200, 200]);
  expect((await Promise.all(answers.map((response) => response.json()))).map((body) => body.joined).sort()).toEqual([false, true]);
  expect(await (await join(ana, id)).json()).toEqual({ joined: false });
});

test("joining and creating a company at the same time keeps one", async () => {
  const { id, rosa } = await store();
  const ana = await account("Ana");
  await invite(rosa, ana.email);
  const [joined, created] = await Promise.all([join(ana, id), call("/api/company", ana.cookie, { name: "Moda Ana", country: "PE" })]);
  const linked = (await userRow(ana)).companyId!;
  if (linked === id) {
    expect(joined.status).toBe(200);
    // Creating answers the company the account already has.
    expect((await created.json()).companyId).toBe(id);
  } else {
    companies.push(linked as CompanyId);
    expect(created.status).toBe(201);
    expect(await answer(joined)).toEqual([409, "ALREADY_IN_COMPANY"]);
    expect(await invitationsOf(id)).toHaveLength(1);
  }
});

test("an account sees only invitations for its own verified email", async () => {
  const { id, rosa } = await store();
  const ana = await account("Ana");
  const luis = await account("Luis");
  await invite(rosa, ana.email);
  expect((await mine(luis)).invitations).toEqual([]);
  expect((await mine(ana)).invitations).toHaveLength(1);
  expect(await answer(await join(luis, id))).toEqual([409, "INVITATION_UNAVAILABLE"]);
  expect((await userRow(luis)).companyId).toBeNull();
});

test("an unverified account sees no invitations", async () => {
  const { id, rosa } = await store();
  const ana = await account("Ana", { verified: false });
  await invite(rosa, ana.email);
  expect(await answer(await call("/api/invitations", ana.cookie))).toEqual([403, "EMAIL_VERIFICATION_REQUIRED"]);
  expect(await answer(await join(ana, id))).toEqual([403, "EMAIL_VERIFICATION_REQUIRED"]);
  expect((await systemPrisma.$queryRaw<unknown[]>`SELECT * FROM public.account_invitations(${ana.userId})`)).toEqual([]);
});

test("an account with a company cannot join another", async () => {
  const { id, rosa } = await store();
  const other = await company("Moda Ana");
  const ana = await member(other, "Ana", "admin");
  // The administrator gets the same answer as with any address.
  expect(await (await invite(rosa, ana.email)).json()).toMatchObject({ status: "invited", emailSent: true });
  expect(await mine(ana)).toEqual({ email: ana.email, currentCompanyName: "Moda Ana", invitations: [{ companyId: id, companyName: "Kira Store", role: "seller" }] });
  expect(await answer(await join(ana, id))).toEqual([409, "ALREADY_IN_COMPANY"]);
  expect((await userRow(ana)).companyId).toBe(other);
  expect(await invitationsOf(id)).toHaveLength(1);
});

test("two administrators who demote each other leave one", async () => {
  const { id, rosa, luis } = await store();
  const results = await Promise.all([
    companyTeam.changeAccess({ memberId: luis.userId, role: "seller", enabled: false, branchIds: [], warehouseIds: [] }, { companyId: id, userId: rosa.userId }),
    companyTeam.changeAccess({ memberId: rosa.userId, role: "seller", enabled: false, branchIds: [], warehouseIds: [] }, { companyId: id, userId: luis.userId }),
  ]);
  expect(results.map((result) => result.success ? "changed" : result.error.code).sort()).toEqual(["LAST_ADMINISTRATOR", "changed"]);
  expect([(await userRow(rosa)).companyRole, (await userRow(luis)).companyRole].sort()).toEqual(["admin", "seller"]);
});

test("demoting ends that person's connections and not the others'", async () => {
  const { id, rosa, luis } = await store();
  await connect(id, rosa);
  await connect(id, luis);
  const before = await (await call("/api/team", rosa.cookie)).json();
  expect(before.members.every((entry: { hasAssistants: boolean }) => entry.hasAssistants)).toBe(true);
  expect((await call(`/api/team/members/${luis.userId}/role`, rosa.cookie, { role: "seller" }, "PUT")).status).toBe(200);
  expect(await connectedAccounts(id)).toEqual([rosa.userId]);
});

test("promoting again revives no connection", async () => {
  const { id, rosa, luis } = await store();
  await connect(id, luis);
  for (const [path, body] of [["access", { active: false }], ["access", { active: true }], ["role", { role: "seller" }], ["role", { role: "admin" }]] as const)
    expect((await call(`/api/team/members/${luis.userId}/${path}`, rosa.cookie, body, "PUT")).status).toBe(200);
  expect(await connectedAccounts(id)).toEqual([]);
  expect(await userRow(luis)).toEqual({ companyId: id, companyRole: "admin", companyAccessActive: true });
});

test("a deactivated person's orders keep their name", async () => {
  const { id, rosa } = await store();
  const ana = await member(id, "Ana Pérez", "seller");
  const productId = randomUUID();
  const variantId = randomUUID();
  await inTenant(id, () => seedProduct({ id: productId, name: "Polo", qrCode: productId, variants: [{ id: variantId, attributes: { Talla: "M" }, sku: `POLO-${variantId}`, salePrice: 40, purchasePrice: 18, qrCode: variantId, stock: 5n }] }));
  const orderId = randomUUID();
  expect((await call("/api/orders", ana.cookie, { id: orderId, items: [{ variantId, quantity: 1 }] })).status).toBe(201);
  expect((await call(`/api/team/members/${ana.userId}/access`, rosa.cookie, { active: false }, "PUT")).status).toBe(200);
  expect(await answer(await call(`/api/orders/${orderId}`, ana.cookie))).toEqual([403, "ACCESS_DEACTIVATED"]);
  expect(await answer(await call("/api/invitations", ana.cookie))).toEqual([403, "ACCESS_DEACTIVATED"]);
  expect((await inTenant(id, () => prisma.order.findFirstOrThrow({ where: { id: orderId } }))).sellerId).toBe(ana.userId);
  expect(await inTenant(id, () => userRepository.findUserNames([ana.userId]))).toEqual({ success: true, data: new Map([[ana.userId, "Ana Pérez"]]) });
});

test("another company's administrator cannot see or change this team", async () => {
  const { id, rosa, luis } = await store();
  const outsider = await member(await company("Moda Ana"), "Eva", "admin");
  await invite(rosa, `pending-${randomUUID()}@example.test`);
  const [row] = await invitationsOf(id);
  const seen = await (await call("/api/team", outsider.cookie)).json();
  expect(seen.members.map((entry: { name: string }) => entry.name)).toEqual(["Eva"]);
  expect(seen.invitations).toEqual([]);
  expect(await answer(await call(`/api/team/members/${luis.userId}/role`, outsider.cookie, { role: "seller" }, "PUT"))).toEqual([404, "MEMBER_NOT_FOUND"]);
  expect(await answer(await call(`/api/team/members/${luis.userId}/access`, outsider.cookie, { active: false }, "PUT"))).toEqual([404, "MEMBER_NOT_FOUND"]);
  expect(await answer(await call(`/api/team/invitations/${row!.id}/resend`, outsider.cookie, { language: "es" }))).toEqual([404, "INVITATION_NOT_FOUND"]);
  expect((await call(`/api/team/invitations/${row!.id}`, outsider.cookie, undefined, "DELETE")).status).toBe(204);
  expect(await invitationsOf(id)).toHaveLength(1);
  expect(await userRow(luis)).toEqual({ companyId: id, companyRole: "admin", companyAccessActive: true });
});

test("an administrator demoted with Equipo open is refused and told so", async () => {
  const { id, rosa, luis } = await store();
  const ana = await member(id, "Ana", "seller");
  expect((await call(`/api/team/members/${luis.userId}/role`, rosa.cookie, { role: "seller" }, "PUT")).status).toBe(200);
  expect(await answer(await call(`/api/team/members/${ana.userId}/access`, luis.cookie, { active: false }, "PUT"))).toEqual([403, "PERMISSION_DENIED"]);
  expect((await userRow(ana)).companyAccessActive).toBe(true);
  // A request whose access was loaded before the demotion is checked again under the lock.
  const stale = await companyTeam.setAccess(ana.userId, false, { companyId: id, userId: luis.userId });
  expect(stale).toMatchObject({ success: false, error: { code: "PERMISSION_DENIED" } });
  expect(await answer(await call(`/api/team/members/${rosa.userId}/role`, rosa.cookie, { role: "seller" }, "PUT"))).toEqual([409, "OWN_ACCESS"]);
  expect(await answer(await call(`/api/team/members/${rosa.userId}/access`, rosa.cookie, { active: false }, "PUT"))).toEqual([409, "OWN_ACCESS"]);
});
