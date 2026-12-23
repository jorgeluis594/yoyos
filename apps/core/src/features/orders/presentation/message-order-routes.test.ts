import express from "express";
import { afterAll, describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { createMessageOrderRoutes } from "@core/src/features/orders/presentation/message-order-routes";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

const messageId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

async function start(findChatOrders: Parameters<typeof createMessageOrderRoutes>[0]["findChatOrders"]) {
  const app = express();
  app.use(express.json());
  app.use((_request, response, next) => { response.locals.auth = { permissions: permissionsOf("admin") }; next(); });
  app.use("/api/messages", createMessageOrderRoutes({ findChatOrders }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("not bound");
  servers.push(server);
  return (body: unknown) => fetch(`http://127.0.0.1:${address.port}/api/messages/orders`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
const servers: { close: () => void }[] = [];
afterAll(() => servers.forEach((server) => server.close()));

describe("POST /api/messages/orders", () => {
  test("answers 400 INVALID_INPUT for an unknown field in the chat orders request", async () => {
    const find = vi.fn();
    const post = await start(find);
    const response = await post({ version: 1, messageIds: [messageId], extra: true });
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("INVALID_INPUT");
    expect(find).not.toHaveBeenCalled();
  });

  test("answers 503 when the chat orders read is unavailable", async () => {
    const post = await start(async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }));
    expect((await post({ version: 1, messageIds: [messageId] })).status).toBe(503);
  });

  test("answers 400 when the ids belong to two chats", async () => {
    const post = await start(async () => err({ code: "INVALID_INPUT", message: "two chats" }));
    expect((await post({ version: 1, messageIds: [messageId] })).status).toBe(400);
  });

  test("answers empty marks and no order in progress with no-store", async () => {
    const post = await start(async () => ok({ marks: [], orderInProgress: null }));
    const response = await post({ version: 1, messageIds: [messageId] });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ version: 1, marks: [], orderInProgress: null });
  });
});
