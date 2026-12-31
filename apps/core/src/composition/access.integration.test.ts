import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import { RouterContextProvider } from "react-router";
import { WebSocket } from "ws";
import { afterAll, expect, test, vi } from "vitest";
import { ok, err } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { linkQrSocketPath } from "@shared/contracts/whatsapp-link-qr";
import { app } from "@core/src/app";
import { loader as callbackLoader } from "@core/app/routes/social-account-callback";
import { action as authorizeAction, loader as authorizeLoader } from "@core/app/routes/assistant-authorize";
import { requirePublicFeature } from "@core/app/page-access";
import { middleware as privateAccess } from "@core/app/private-access";
import { loadApiAccess, requireApiCompany } from "@core/src/shared/infrastructure/api-auth-middleware";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { companyRepository } from "@core/src/features/companies/infrastructure/company-repository";
import { pushDeviceRepository } from "@core/src/features/notifications/infrastructure/push-device-repository";
import { createLinkQrHub } from "@core/src/features/whatsapp-link/link-qr-hub";
import { attachLinkQrSocket } from "@core/src/features/whatsapp-link/link-qr-socket";
import { defineFeature } from "@core/src/features/business-features/domain/feature";
import { isFeatureOn } from "@core/src/features/business-features/composition";
import { requireApiFeature } from "@core/src/features/business-features/presentation/feature-guard";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { runFeaturesCommand } from "@core/src/features/business-features/presentation/features-command";

/** A feature that exists only for these tests: production declares none. */
const testOnly = defineFeature("test_only");

const listen = async (handler: express.Express) => {
  const server = handler.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind");
  return { server, base: `http://127.0.0.1:${address.port}` };
};
const main = await listen(app);
const featureApp = express();
featureApp.get("/api/test-feature", loadApiAccess, requireApiCompany, requireApiFeature(testOnly), (_request, response) => { response.json({ on: true }); });
const guarded = await listen(featureApp);
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const json = { origin, "content-type": "application/json" };
const password = "test-password-123";
const userIds: string[] = [];
const companyIds: string[] = [];

async function account() {
  const email = `access-${randomUUID()}@example.test`;
  const signup = await fetch(`${main.base}/api/auth/sign-up/email`, { method: "POST", headers: json, body: JSON.stringify({ name: "Ana", email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  userIds.push(userId);
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true } });
  const login = await fetch(`${main.base}/api/auth/sign-in/email`, { method: "POST", headers: json, body: JSON.stringify({ email, password }) });
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { userId, cookie };
}

async function company(name = "Kira Store") {
  const companyId = randomUUID() as CompanyId;
  companyIds.push(companyId);
  await withTenantIsolation(companyId, async () => await prisma.company.create({ data: { id: companyId, name, country: "PE" } }));
  return companyId;
}

async function member(name?: string) {
  const [user, companyId] = [await account(), await company(name)];
  await systemPrisma.user.update({ where: { id: user.userId }, data: { companyId, companyRole: "admin" } });
  return { ...user, companyId };
}

const setActive = (userId: string, active: boolean) => systemPrisma.user.update({ where: { id: userId }, data: { companyAccessActive: active } });
const get = (path: string, cookie: string, base = main.base) => fetch(`${base}${path}`, { headers: { cookie, origin } });
const store = () => createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");

async function command(...args: string[]) {
  const output: string[] = [];
  const code = await runFeaturesCommand({ args, declared: [testOnly], store: store(), print: (text) => output.push(text), fail: (text) => output.push(text) });
  return { code, output: output.join("\n") };
}

afterAll(async () => {
  const admin = createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");
  for (const companyId of companyIds) await admin.setFeature(companyId as CompanyId, testOnly, false);
  await systemPrisma.user.deleteMany({ where: { id: { in: userIds } } });
  for (const companyId of companyIds) await withTenantIsolation(companyId, async () => await prisma.company.delete({ where: { id: companyId } }));
  for (const { server } of [main, guarded]) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("the creator of a company is its administrator", async () => {
  const user = await account();
  const response = await fetch(`${main.base}/api/company`, { method: "POST", headers: { ...json, cookie: user.cookie }, body: JSON.stringify({ name: "Kira Store", country: "PE" }) });
  expect(response.status).toBe(201);
  companyIds.push((await response.json()).companyId);
  expect(await systemPrisma.user.findUnique({ where: { id: user.userId }, select: { companyRole: true, companyAccessActive: true } }))
    .toEqual({ companyRole: "admin", companyAccessActive: true });
});

test("a user cannot be linked to a company without a role", async () => {
  const [user, companyId] = [await account(), await company()];
  await expect(systemPrisma.user.update({ where: { id: user.userId }, data: { companyId } })).rejects.toThrow(/user_company_role_presence/);
});

test("GET /api/me describes a deactivated person", async () => {
  const ana = await member();
  await setActive(ana.userId, false);
  const response = await get("/api/me", ana.cookie);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "deactivated", user: { id: ana.userId, name: "Ana", companyId: ana.companyId }, company: { id: ana.companyId, name: "Kira Store", country: "PE" } });
});

test("every private route refuses a deactivated person", async () => {
  const ana = await member();
  expect((await get("/api/orders", ana.cookie)).status).toBe(200);
  await setActive(ana.userId, false);
  const mounts = ["messages", "contacts", "push-devices/current", "wallet-payments", "seller-notices", "whatsapp-link/qr", "company/payment-methods", "company/dispatch-sender",
    "dispatch-labels", "courier-upload-files", "stock", `products/${randomUUID()}/variants`, "products", "orders", "customers", "delivery-settings", "catalog", "store-appearance", "order-closing", "images"];
  for (const path of mounts) for (const method of ["GET", "POST"]) {
    const response = await fetch(`${main.base}/api/${path}`, { method, headers: { ...json, cookie: ana.cookie }, ...method === "POST" ? { body: "{}" } : {} });
    expect([response.status, (await response.json()).code], `${method} ${path}`).toEqual([403, "ACCESS_DEACTIVATED"]);
  }
});

/** What the guard of private pages and data routes throws for a request, without the page behind it. */
const guardOf = (path: string, headers: Record<string, string>, method = "GET") =>
  Promise.resolve(privateAccess[0]!({ request: new Request(`${origin}${path}`, { method, headers }), context: new RouterContextProvider(), params: {} } as never, async () => new Response()))
    .then(() => { throw new Error("Not refused"); }, (thrown: Response) => thrown);
const data = "/es-PE/cash-register/data";

test("a data request without a session answers 401 in JSON", async () => {
  const response = await guardOf(data, { accept: "application/json" });
  expect([response.status, response.headers.get("cache-control"), (await response.json()).code]).toEqual([401, "no-store", "UNAUTHENTICATED"]);
});

test("a data request of a deactivated person answers 403 ACCESS_DEACTIVATED in JSON", async () => {
  const ana = await member();
  await setActive(ana.userId, false);
  const response = await guardOf(data, { accept: "application/json", cookie: ana.cookie });
  expect([response.status, (await response.json()).code]).toEqual([403, "ACCESS_DEACTIVATED"]);
});

test("a page, a form and the router's data request without a session still redirect to sign in", async () => {
  const requests = [guardOf(data, { accept: "text/html,application/xhtml+xml" }), guardOf(data, { accept: "text/html" }, "POST"), guardOf(`${data}.data`, { accept: "*/*" })];
  for (const response of await Promise.all(requests)) expect([response.status, response.headers.get("location")]).toEqual([302, "/es-PE/login"]);
});

test("a role change applies to the next request of an open session", async () => {
  const ana = await member();
  expect((await (await get("/api/me", ana.cookie)).json()).permissions).toContain("team.manage");
  await systemPrisma.user.update({ where: { id: ana.userId }, data: { companyRole: "seller" } });
  const answer = await (await get("/api/me", ana.cookie)).json();
  expect(answer.permissions).toContain("orders.sell");
  expect(answer.permissions).not.toContain("team.manage");
});

test("a feature is on for one company and off for another, with and without a person", async () => {
  const [kira, moda] = [await member(), await member("Moda Ana")];
  expect((await command("on", kira.companyId, "test_only")).code).toBe(0);
  expect((await get("/api/test-feature", kira.cookie, guarded.base)).status).toBe(200);
  const refused = await get("/api/test-feature", moda.cookie, guarded.base);
  expect([refused.status, (await refused.json()).code]).toEqual([403, "FEATURE_OFF"]);
  expect(await isFeatureOn(kira.companyId, testOnly)).toEqual(ok(true));
  expect(await isFeatureOn(moda.companyId, testOnly)).toEqual(ok(false));
  expect((await (await get("/api/me", kira.cookie)).json()).features).toEqual(["test_only"]);
  expect((await (await get("/api/me", moda.cookie)).json()).features).toEqual([]);
});

test("a public page of a feature that is off answers 404", async () => {
  const companyId = await company();
  await expect(requirePublicFeature(companyId, testOnly)).rejects.toMatchObject({ status: 404 });
  await command("on", companyId, "test_only");
  await expect(requirePublicFeature(companyId, testOnly)).resolves.toBeUndefined();
});

test("switching a feature off keeps its data", async () => {
  const companyId = await company();
  await command("on", companyId, "test_only");
  const customerId = randomUUID();
  await withTenantIsolation(companyId, async () => await prisma.customer.create({ data: { id: customerId, createdAt: new Date(), name: "Carla", phone: null, documentType: null, documentNumber: null } }));
  expect((await command("off", companyId, "test_only")).output).toBe("Kira Store: test_only quedó desactivada.");
  expect(await isFeatureOn(companyId, testOnly)).toEqual(ok(false));
  await withTenantIsolation(companyId, async () => expect(await prisma.customer.count({ where: { id: customerId } })).toBe(1));
  await withTenantIsolation(companyId, async () => await prisma.customer.deleteMany());
});

test("a company cannot read another company's features", async () => {
  const [kira, moda] = [await company(), await company("Moda Ana")];
  await command("on", kira, "test_only");
  await withTenantIsolation(moda, async () => expect(await prisma.businessFeature.findMany({ where: { companyId: kira } })).toEqual([]));
});

test("the application role cannot switch a feature, not even its own company's", async () => {
  const [kira, moda] = [await company(), await company("Moda Ana")];
  await command("on", kira, "test_only");
  await command("on", moda, "test_only");
  await withTenantIsolation(moda, async () => {
    await expect(prisma.businessFeature.create({ data: { feature: "another" } })).rejects.toThrow(/permission denied/);
    await expect(prisma.businessFeature.updateMany({ data: { feature: "another" } })).rejects.toThrow(/permission denied/);
    await expect(prisma.businessFeature.deleteMany()).rejects.toThrow(/permission denied/);
  });
  expect(await isFeatureOn(moda, testOnly)).toEqual(ok(true));
});

test("the command switches only the named company", async () => {
  const [kira, moda] = [await company(), await company("Moda Ana")];
  await command("on", moda, "test_only");
  expect(await command("on", kira, "test_only")).toEqual({ code: 0, output: "Kira Store: test_only quedó activada." });
  expect(await command("on", kira, "test_only")).toEqual({ code: 0, output: "Kira Store: test_only ya estaba activada. No se cambió nada." });
  expect((await command("off", kira, "test_only")).code).toBe(0);
  expect((await command("list", moda)).output).toBe("Moda Ana\ntest_only: activada");
  expect((await command("on", randomUUID(), "test_only")).code).toBe(1);
  expect(await isFeatureOn(kira, testOnly)).toEqual(ok(false));
});

test("creating a company is refused to a deactivated person", async () => {
  const ana = await member();
  await setActive(ana.userId, false);
  const response = await fetch(`${main.base}/api/company`, { method: "POST", headers: { ...json, cookie: ana.cookie }, body: JSON.stringify({ name: "Otra", country: "PE" }) });
  expect([response.status, (await response.json()).code]).toEqual([403, "ACCESS_DEACTIVATED"]);
  expect((await systemPrisma.user.findUniqueOrThrow({ where: { id: ana.userId } })).companyId).toBe(ana.companyId);
});

const routeArgs = (request: Request) => ({ request, params: {}, context: new RouterContextProvider() }) as never;

test("the social callback of a deactivated person connects nothing", async () => {
  const ana = await member();
  await setActive(ana.userId, false);
  const answer = await callbackLoader(routeArgs(new Request(`${origin}/tiktok/callback?state=s&code=c`, { headers: { cookie: ana.cookie } })))
    .then(() => { throw new Error("Expected a redirect"); }, (thrown: Response) => thrown);
  expect(answer.headers.get("location")).toBe("/access-deactivated");
  expect(answer.headers.get("set-cookie")).toContain("Max-Age=0");
  await withTenantIsolation(ana.companyId, async () => expect(await prisma.socialAccountConnection.count()).toBe(0));
});

test("a deactivated person cannot authorize an assistant", async () => {
  const ana = await member();
  await setActive(ana.userId, false);
  const url = `${origin}/assistants/authorize?client_id=c1&sig=abc`;
  expect(await authorizeLoader(routeArgs(new Request(url, { headers: { cookie: ana.cookie } })))).toEqual({ state: "deactivated", storeName: "Kira Store" });
  const form = new URLSearchParams({ intent: "allow", request: "client_id=c1&sig=abc", allowWrites: "on" });
  const answer = await authorizeAction(routeArgs(new Request(url, { method: "POST", body: form, headers: { cookie: ana.cookie, "content-type": "application/x-www-form-urlencoded" } })));
  expect(answer).toMatchObject({ data: { error: "deactivated", storeName: "Kira Store" }, init: { status: 403 } });
  await withTenantIsolation(ana.companyId, async () => expect(await prisma.assistantConnection.count()).toBe(0));
});

const sessionIdOf = async (cookie: string) => (await systemPrisma.session.findUniqueOrThrow({ where: { token: decodeURIComponent(cookie.split("=")[1] ?? "").split(".")[0] } })).id;

test("a deactivated person's device receives no notice", async () => {
  const ana = await member();
  const registered = await fetch(`${main.base}/api/push-devices/current`, { method: "PUT", headers: { ...json, cookie: ana.cookie },
    body: JSON.stringify({ version: 1, token: `ExponentPushToken[${randomUUID()}]`, platform: "android", locale: "es" }) });
  expect(registered.status).toBe(204);
  const sessionId = await sessionIdOf(ana.cookie);
  const device = () => pushDeviceRepository.findForSession(sessionId, ana.companyId);
  expect(await device()).toMatchObject({ success: true, data: { userId: ana.userId } });
  await setActive(ana.userId, false);
  expect(await device()).toEqual(ok(null));
  await setActive(ana.userId, true);
  expect(await device()).toMatchObject({ success: true, data: { userId: ana.userId } });
});

async function openSocket(cookie: string) {
  const server = createServer();
  attachLinkQrSocket(server, createLinkQrHub(), 50);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Socket server did not bind");
  const host = `127.0.0.1:${address.port}`;
  const client = new WebSocket(`ws://${host}${linkQrSocketPath}`, { headers: { cookie, origin: `http://${host}` } });
  await new Promise<void>((resolve, reject) => { client.once("open", () => resolve()); client.once("error", reject); });
  const closed = new Promise<number>((resolve) => client.once("close", (code) => resolve(code)));
  return { client, closed, close: () => { client.terminate(); server.closeAllConnections(); server.close(); } };
}

test("the link QR socket closes after a deactivation", async () => {
  const ana = await member();
  const socket = await openSocket(ana.cookie);
  try {
    await setActive(ana.userId, false);
    expect(await socket.closed).toBe(1008);
    await expect(openSocket(ana.cookie)).rejects.toThrow(/403/);
  } finally { socket.close(); }
});

test("the link QR socket stays open when the access check fails", async () => {
  const ana = await member();
  const socket = await openSocket(ana.cookie);
  const failing = vi.spyOn(companyRepository, "findCompanyAccess").mockResolvedValue(err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }));
  try {
    await vi.waitFor(() => expect(failing.mock.calls.length).toBeGreaterThanOrEqual(3), { timeout: 10_000 });
    expect(socket.client.readyState).toBe(WebSocket.OPEN);
  } finally { failing.mockRestore(); socket.close(); }
});
