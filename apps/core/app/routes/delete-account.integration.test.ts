import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { systemPrisma, prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { auth } from "@core/src/shared/infrastructure/auth";
import { createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import { action, headers, loader } from "@core/app/routes/delete-account";

const password = "test-password-123";
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const companies: string[] = [];
const emails: string[] = [];

async function person(companyId?: string) {
  const email = `page-${randomUUID()}@example.test`;
  emails.push(email);
  await auth.api.signUpEmail({ body: { name: "Rosa", email, password } });
  const { id } = await systemPrisma.user.update({ where: { email }, data: { emailVerified: true, ...companyId ? { companyId, companyRole: "admin", companyAccessActive: false } : {} } });
  const signedIn = await auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
  return { id, email, cookie: signedIn.headers.get("set-cookie")!.split(";")[0]! };
}

const request = (cookie: string, form?: Record<string, string>) => new Request(`${origin}/delete-account`, {
  method: form ? "POST" : "GET", headers: { cookie, origin }, ...form ? { body: new URLSearchParams(form) } : {} });
const load = (cookie: string) => loader({ request: request(cookie) } as never);
const remove = (cookie: string, secret: string) => action({ request: request(cookie, { intent: "delete", password: secret, scope: "account" }) } as never);

afterAll(async () => {
  await systemPrisma.user.deleteMany({ where: { OR: [{ email: { in: emails } }, { companyId: { in: companies } }] } });
  for (const id of companies) await withTenantIsolation(id, async () => { await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.deleteMany({ where: { id } }); });
  await systemPrisma.$disconnect();
});

test("without a session the page only explains, and it is never framed or cached", async () => {
  expect(await load("")).toMatchObject({ state: "signed_out" });
  expect(Object.fromEntries(headers())).toEqual({ "cache-control": "no-store", "content-security-policy": "frame-ancestors 'none'", "x-frame-options": "DENY" });
});

test("a person without a business and a deactivated one delete their account on the page, which ends their session", async () => {
  const companyId = randomUUID();
  companies.push(companyId);
  await withTenantIsolation(companyId, async () => await createTestCompany({ data: { id: companyId, name: "Kira Store", country: "PE" } }));
  for (const [gone, row] of [[await person(), null], [await person(companyId), "deleted"]] as const) {
    const page = await load(gone.cookie);
    expect(page).toMatchObject({ state: "ready", userId: gone.id, preview: { email: gone.email } });
    expect(await remove(gone.cookie, "wrong-password-1")).toMatchObject({ data: { error: "password" } });
    const scope = page.state === "ready" ? page.preview.scope : "account";
    const answer = await action({ request: request(gone.cookie, { intent: "delete", password, scope }) } as never);
    expect(answer).toMatchObject({ data: { done: scope } });
    expect(new Headers((answer as { init: ResponseInit }).init.headers).get("set-cookie")).toContain("Max-Age=0");
    expect(await load(gone.cookie)).toMatchObject({ state: "signed_out" });
    const stored = await systemPrisma.user.findUnique({ where: { id: gone.id } });
    if (row === null) expect(stored).toBeNull();
    else expect(stored).toMatchObject({ name: "", deletedAt: expect.any(Date) });
  }
});
