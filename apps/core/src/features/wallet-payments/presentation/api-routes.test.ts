import express from "express";
import { afterEach, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { registerWalletPaymentResponseSchema } from "@shared/contracts/wallet-payments";
import { createWalletPaymentRoutes, type WalletPaymentRoutesDependencies } from "@core/src/features/wallet-payments/presentation/api-routes";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

const id = "00000000-0000-4000-8000-000000000001";
const receivedAt = new Date("2026-12-07T10:43:00Z");
const body = { id, provider: "yape", amount: { amount: 25, currency: "PEN" }, senderName: "Lucía Quispe", code: "482", occurredAt: "2026-12-07T10:42:00.000Z" };
const servers: import("node:http").Server[] = [];

function deps(overrides: Partial<WalletPaymentRoutesDependencies> = {}): WalletPaymentRoutesDependencies {
  return { register: vi.fn(async () => ok({ status: "created" as const, receivedAt })), keyConfigured: () => true, allow: () => ({ allowed: true }), ...overrides };
}

async function post(dependencies: WalletPaymentRoutesDependencies, payload: unknown = body, options: { session?: boolean; contentType?: string } = {}) {
  const app = express();
  app.use(express.json());
  app.use((_request, response, next) => {
    if (options.session !== false) response.locals.auth = { permissions: permissionsOf("admin"), company: { id: "00000000-0000-4000-8000-000000000002" }, user: { id: "seller" } };
    next();
  });
  app.use("/api/wallet-payments", createWalletPaymentRoutes(dependencies));
  const server = app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  const response = await fetch(`http://127.0.0.1:${address.port}/api/wallet-payments`, { method: "POST",
    headers: { "content-type": options.contentType ?? "application/json" }, body: typeof payload === "string" ? payload : JSON.stringify(payload) });
  return { status: response.status, body: await response.json() };
}
afterEach(async () => { await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve())))); });

test("answers 201 for a created read payment and 200 for a duplicate", async () => {
  const created = await post(deps());
  expect(created.status).toBe(201);
  expect(registerWalletPaymentResponseSchema.parse(created.body)).toEqual({ id, status: "created", receivedAt: receivedAt.toISOString() });
  expect((await post(deps({ register: async () => ok({ status: "duplicate" as const, receivedAt }) }))).status).toBe(200);
  expect((await post(deps({ register: async () => ok({ status: "expired" as const, receivedAt }) }))).status).toBe(200);
});

test("answers 400 for an amount with three decimals", async () => {
  const register = vi.fn();
  const result = await post(deps({ register }), { ...body, amount: { amount: 25.123, currency: "PEN" } });
  expect(result).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  expect(register).not.toHaveBeenCalled();
});

test("answers 415 for a body that is not JSON", async () => {
  expect(await post(deps(), "id=1", { contentType: "text/plain" })).toMatchObject({ status: 415 });
});

test("answers 429 after the per-user limit in one minute", async () => {
  let calls = 0;
  const allow = () => (++calls <= 60 ? { allowed: true as const } : { allowed: false as const, retryAfterSeconds: 12 });
  const dependencies = deps({ allow });
  for (let call = 0; call < 60; call++) expect((await post(dependencies)).status).toBe(201);
  expect(await post(dependencies)).toMatchObject({ status: 429, body: { code: "RATE_LIMITED" } });
});

test("answers 401 without a session", async () => {
  expect(await post(deps(), body, { session: false })).toMatchObject({ status: 401, body: { code: "UNAUTHENTICATED" } });
});

test("answers 503 without the sender key and 409 when the reader is unavailable", async () => {
  expect((await post(deps({ keyConfigured: () => false }))).status).toBe(503);
  expect(await post(deps({ register: async () => err({ code: "WALLET_READER_UNAVAILABLE" as const, message: "x" }) }))).toMatchObject({ status: 409, body: { code: "WALLET_READER_UNAVAILABLE" } });
  expect(await post(deps({ register: async () => err({ code: "WALLET_PAYMENT_CONFLICT" as const, message: "x" }) }))).toMatchObject({ status: 409, body: { code: "WALLET_PAYMENT_CONFLICT" } });
  expect(await post(deps({ register: async () => err({ code: "INVALID_WALLET_PAYMENT" as const, message: "x" }) }))).toMatchObject({ status: 422, body: { code: "INVALID_WALLET_PAYMENT" } });
  expect((await post(deps({ register: async () => err({ code: "EVENT_PUBLICATION_FAILED" as const, message: "x" }) }))).status).toBe(503);
});
