import express from "express";
import { afterEach, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { chatPendingsErrorSchema, resolutionResponseSchema } from "@shared/contracts/chat-pendings";
import { createMessagePendingRoutes, type MessagePendingRoutesDependencies } from "@core/src/features/orders/presentation/message-pending-routes";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

const id = "00000000-0000-4000-8000-000000000001";
const revision = "2026-12-26T12:00:00.000Z";
const body = { version: 1, resolutionId: id, revision, variantId: id, quantity: 1, seen: null };
const servers: import("node:http").Server[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve())))); });

const unused = async (): Promise<never> => { throw new Error("Not expected"); };

async function post(path: string, sent: unknown, deps: Partial<MessagePendingRoutesDependencies>) {
  const app = express();
  app.use(express.json());
  app.use((_request, response, next) => { response.locals.auth = { permissions: permissionsOf("admin"), company: { id, country: "PE" }, user: { id: "seller", name: "Seller" } }; next(); });
  app.use("/api/messages", createMessagePendingRoutes({ load: unused, resolve: unused, ask: unused, undo: unused, ...deps }));
  const server = app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  const response = await fetch(`http://127.0.0.1:${address.port}/api/messages${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sent) });
  return { status: response.status, body: await response.json() };
}

test("answers the resolution id of an added pending", async () => {
  const resolve = vi.fn(async () => ok({ resolutionId: id as never, written: null }));
  const result = await post(`/${id}/pendings/${id}/add`, body, { resolve });
  expect(result.status).toBe(200);
  expect(resolutionResponseSchema.parse(result.body)).toEqual({ version: 1, resolutionId: id });
  expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ choice: { kind: "add", variantId: id, quantity: 1, seen: null } }), expect.objectContaining({ userId: "seller" }));
});

test.each([
  [{ code: "MESSAGE_NOT_FOUND" }, 404, { code: "NOT_FOUND" }],
  [{ code: "PENDING_RESOLVED" }, 409, { code: "PENDING_RESOLVED" }],
  [{ code: "PENDING_CHANGED" }, 409, { code: "PENDING_CHANGED" }],
  [{ code: "ORDER_CLOSED", orderNumber: 1048 }, 409, { code: "ORDER_CLOSED", orderNumber: 1048 }],
  [{ code: "VARIANT_NOT_FOUND", variantId: id }, 422, { code: "VARIANT_NOT_FOUND", variantId: id }],
  [{ code: "QUANTITY_ABOVE_LIMIT" }, 422, { code: "QUANTITY_ABOVE_LIMIT" }],
  [{ code: "PERSISTENCE_UNAVAILABLE" }, 503, { code: "SERVICE_UNAVAILABLE" }],
])("answers %o as %i", async (error, status, expected) => {
  const result = await post(`/${id}/pendings/${id}/add`, body, { resolve: async () => err({ ...error, message: "x" }) as never });
  expect(result.status).toBe(status);
  expect(chatPendingsErrorSchema.parse(result.body)).toMatchObject(expected);
});

test("answers a choice that does not exist as not found and a refused undo with its reason", async () => {
  const undo = (code: string) => post(`/resolutions/${id}/undo`, { version: 1 }, { undo: async () => err({ code, message: "x", reason: "later_change" }) as never });
  expect(await undo("RESOLUTION_NOT_FOUND")).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
  expect(await undo("UNDO_REFUSED")).toMatchObject({ status: 409, body: { code: "UNDO_REFUSED", reason: "later_change" } });
});

test("refuses a body out of contract", async () => {
  expect(await post(`/${id}/pendings/${id}/ask`, { version: 1 }, {})).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  expect(await post("/pendings", { version: 1, messageIds: [] }, {})).toMatchObject({ status: 400 });
});
