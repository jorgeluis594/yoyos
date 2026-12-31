import { randomInt, randomUUID } from "node:crypto";
import { RouterContextProvider } from "react-router";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import type { CompanyId } from "@shared/identity";
import { privateUserContext } from "@core/app/private-user-context";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { fakeMetaCredentials, startFakeMetaServer, type FakeMeta } from "@core/src/features/messaging-connection/infrastructure/meta/fake-meta-server";
import { permissionsOf, type Role } from "@core/src/features/users/domain/role-permissions";

let fake: FakeMeta;
let page: typeof import("@core/app/routes/messaging-connection");
const companies: CompanyId[] = [];

beforeAll(async () => {
  fake = await startFakeMetaServer();
  vi.stubEnv("META_API_URL", fake.url);
  vi.stubEnv("META_APP_ID", fakeMetaCredentials.appId);
  vi.stubEnv("META_APP_SECRET", fakeMetaCredentials.appSecret);
  vi.stubEnv("META_SIGNUP_CONFIGURATION_ID", fakeMetaCredentials.configurationId);
  page = await import("@core/app/routes/messaging-connection");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await fake.close();
});
afterEach(async () => {
  for (const companyId of companies.splice(0)) await withTenantIsolation(companyId, async () => {
    await prisma.messagingConnection.deleteMany();
    await prisma.messagingNumberMark.deleteMany();
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
});

async function company() {
  const companyId = randomUUID() as CompanyId;
  companies.push(companyId);
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Tienda Demo", country: "PE" } }); });
  return companyId;
}

function contextOf(companyId: CompanyId, role: Role = "admin", features: string[] = ["official_whatsapp"]) {
  const context = new RouterContextProvider();
  context.set(privateUserContext, { permissions: permissionsOf(role), features, company: { id: companyId, name: "Tienda Demo", country: "PE" }, user: { id: randomUUID(), name: "Rosa" } } as never);
  return context;
}
const load = (context: RouterContextProvider) => page.loader({ context, params: {}, request: new Request("http://localhost/es-PE/settings/messaging") } as never);
const act = (context: RouterContextProvider, form: Record<string, string>) =>
  page.action({ context, params: {}, request: new Request("http://localhost/es-PE/settings/messaging", { method: "POST", body: new URLSearchParams(form) }) } as never);
const connectForm = () => ({ intent: "connect", code: "signup-code", externalAccountId: fake.script.accountId, externalNumberId: fake.script.numberId });

test("the page and its action refuse a seller and a business with the feature off", async () => {
  const companyId = await company();
  for (const [context, reason] of [[contextOf(companyId, "seller"), "section_forbidden"], [contextOf(companyId, "admin", []), "feature_off"]] as const) {
    await expect(load(context)).rejects.toMatchObject({ data: { reason }, init: { status: 403 } });
    for (const form of [connectForm(), { intent: "disconnect" }]) {
      await expect(act(context, form)).rejects.toBeDefined();
    }
  }
  expect(await withTenantIsolation(companyId, async () => await prisma.messagingConnection.count())).toBe(0);
  expect(fake.requests).toHaveLength(0);
});

test("connects and disconnects from the page and answers 200 also on failure", async () => {
  const companyId = await company();
  const context = contextOf(companyId);
  fake.script.displayPhoneNumber = `519${randomInt(10_000_000, 100_000_000)}`;
  expect(await load(context)).toMatchObject({ connection: { kind: "not_connected" }, store: "Tienda Demo" });

  expect(await act(context, { ...connectForm(), externalAccountId: "../secret" })).toMatchObject({ data: { intent: "connect", result: "failed" }, init: null });
  expect(fake.requests).toHaveLength(0);
  expect(await act(context, connectForm())).toMatchObject({ data: { intent: "connect", result: "connected" }, init: null });
  expect(await load(context)).toMatchObject({ connection: { kind: "connected", phoneNumber: `+${fake.script.displayPhoneNumber}` } });
  expect(await act(context, { intent: "disconnect" })).toMatchObject({ data: { intent: "disconnect", result: "disconnected" }, init: null });
  expect(await load(context)).toMatchObject({ connection: { kind: "not_connected" } });
});

test("what the page sends to the browser contains neither the access nor the app secret", async () => {
  const context = contextOf(await company());
  fake.script.displayPhoneNumber = `519${randomInt(10_000_000, 100_000_000)}`;
  const answer = await act(context, connectForm());
  const loaded = await load(context);
  const sent = JSON.stringify([answer, loaded]);
  expect(fake.accessTokens).not.toHaveLength(0);
  for (const secret of [...fake.accessTokens, fakeMetaCredentials.appSecret, fake.script.accountId, fake.script.numberId]) expect(sent).not.toContain(secret);
  expect(loaded).toMatchObject({ signup: { appId: fakeMetaCredentials.appId, configurationId: fakeMetaCredentials.configurationId, apiVersion: "v27.0" } });
});
