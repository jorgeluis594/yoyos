import express from "express";
import { afterAll, describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { createContactNameRoutes } from "@core/src/features/contacts/presentation/contact-name-routes";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

async function start(findContactNames: Parameters<typeof createContactNameRoutes>[0]["findContactNames"]) {
  const app = express();
  app.use(express.json());
  app.use((_request, response, next) => { response.locals.auth = { permissions: permissionsOf("admin") }; next(); });
  app.use("/api/contacts", createContactNameRoutes({ findContactNames }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("not bound");
  servers.push(server);
  return (body: unknown) => fetch(`http://127.0.0.1:${address.port}/api/contacts/names`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
const servers: { close: () => void }[] = [];
afterAll(() => servers.forEach((server) => server.close()));
const contact = { accountId: "1@lid", chatId: "2@lid" };

describe("POST /api/contacts/names", () => {
  test("answers 400 INVALID_INPUT for a malformed LID", async () => {
    const find = vi.fn();
    const response = await (await start(find))({ version: 1, contacts: [{ accountId: "1@lid", chatId: "no" }] });
    expect(response.status).toBe(400);
    expect(find).not.toHaveBeenCalled();
  });

  test("answers 503 when the contact names read is unavailable", async () => {
    const post = await start(async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }));
    expect((await post({ version: 1, contacts: [contact] })).status).toBe(503);
  });

  test("answers the names with no-store", async () => {
    const post = await start(async () => ok([{ ...contact, customerName: "Lucía" }] as never));
    const response = await post({ version: 1, contacts: [contact] });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ version: 1, contacts: [{ ...contact, customerName: "Lucía" }] });
  });
});
