import { afterAll, expect, test, vi } from "vitest";
import express from "express";
import { requireApiFeature } from "@core/src/features/business-features/presentation/feature-guard";
import { defineFeature } from "@core/src/features/business-features/domain/feature";
import { err, ok } from "@shared/functional";

const resolveCurrentAccess = vi.hoisted(() => vi.fn());
vi.mock("@core/src/shared/infrastructure/current-user", () => ({ resolveCurrentAccess }));
vi.mock("@core/src/shared/infrastructure/persistance", () => ({ withTenantIsolation: (_companyId: string, next: () => void) => next() }));
import { loadApiAccess, requireApiCompany, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";

const app = express();
app.use(loadApiAccess);
app.get("/api/me", (_request, response) => response.json({ unexpected: true }));
const server = app.listen(0);
afterAll(() => server.close());

test.each([
  ["UNAUTHENTICATED", 401, "UNAUTHENTICATED"],
  ["AUTH_SERVICE_UNAVAILABLE", 503, "SERVICE_UNAVAILABLE"],
  ["PERSISTENCE_UNAVAILABLE", 503, "SERVICE_UNAVAILABLE"],
  ["INVALID_STORED_DATA", 500, "INTERNAL_ERROR"],
] as const)("maps %s without treating infrastructure failure as missing session", async (source, status, code) => {
  resolveCurrentAccess.mockResolvedValueOnce(err({ code: source, message: "private detail" }));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server has no port");
  const response = await fetch(`http://127.0.0.1:${address.port}/api/me`);
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ code, error: expect.any(String) });
});

test("keeps the session id in response.locals.auth after the company requirement", async () => {
  const company = { id: "7d3c2a9e-0f43-4c61-9f0e-2d1b8a5c6e11", name: "Shop", country: "PE" };
  resolveCurrentAccess.mockResolvedValueOnce(ok({ status: "ready", sessionId: "sid-1", company,
    user: { id: "user-1", name: "Seller", emailVerified: true, companyId: company.id } }));
  const sessionApp = express();
  sessionApp.use(loadApiAccess, requireApiCompany);
  sessionApp.get("/api/session", (_request, response) => response.json({ sessionId: response.locals.auth.sessionId }));
  const sessionServer = sessionApp.listen(0);
  try {
    const address = sessionServer.address();
    if (!address || typeof address === "string") throw new Error("Test server has no port");
    const response = await fetch(`http://127.0.0.1:${address.port}/api/session`);
    expect(await response.json()).toEqual({ sessionId: "sid-1" });
  } finally { sessionServer.close(); }
});

test("refuses a deactivated person, a missing permission and a feature that is off with their codes", async () => {
  const company = { id: "7d3c2a9e-0f43-4c61-9f0e-2d1b8a5c6e11", name: "Shop", country: "PE" };
  const person = { sessionId: "sid-1", company, user: { id: "user-1", name: "Ana", emailVerified: true, companyId: company.id } };
  const ready = ok({ ...person, status: "ready", permissions: ["orders.view"], features: ["on_here"] });
  const guarded = express();
  guarded.use(loadApiAccess, requireApiCompany);
  guarded.get("/view", requireApiPermission("orders.view"), requireApiFeature(defineFeature("on_here")), (_request, response) => response.sendStatus(204));
  guarded.get("/cancel", requireApiPermission("orders.cancel"), (_request, response) => response.sendStatus(204));
  guarded.get("/off", requireApiFeature(defineFeature("off_here")), (_request, response) => response.sendStatus(204));
  const guardedServer = guarded.listen(0);
  try {
    const address = guardedServer.address();
    if (!address || typeof address === "string") throw new Error("Test server has no port");
    const call = async (path: string, access: unknown = ready) => {
      resolveCurrentAccess.mockResolvedValueOnce(access);
      const response = await fetch(`http://127.0.0.1:${address.port}${path}`);
      return [response.status, response.status === 204 ? null : (await response.json()).code];
    };
    expect(await call("/view")).toEqual([204, null]);
    expect(await call("/cancel")).toEqual([403, "PERMISSION_DENIED"]);
    expect(await call("/off")).toEqual([403, "FEATURE_OFF"]);
    expect(await call("/view", ok({ ...person, status: "deactivated" }))).toEqual([403, "ACCESS_DEACTIVATED"]);
  } finally { guardedServer.close(); }
});
