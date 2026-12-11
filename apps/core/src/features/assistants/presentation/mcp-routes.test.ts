import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { ok } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import type { AssistantConnectionId } from "@core/src/features/assistants/domain/assistant-connection";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import { auditAccessData, clientId, ownerAccess } from "@core/src/features/assistants/application/assistant-fixtures";
import type { ToolModule } from "@core/src/features/assistants/presentation/tool-module";
import { createToolRegistry } from "@core/src/features/assistants/presentation/tool-registry";
import { readOnlyWriteMessage } from "@core/src/features/assistants/presentation/tools/product-writes-texts";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { assistantAccessOf, mcpRoutes } from "@core/src/features/assistants/presentation/mcp-routes";

const stored = {
  companyId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0002", userId: "user-1", connectionId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0001",
  scopes: ["orders:read", "products:read", "product_photos:read", "products:write"], lastUsedAt: null,
  oauthClientId: "client-1", agentName: "Claude", returnTarget: { kind: "web", domain: "claude.ai" }, authorizedByUserId: "user-1",
};
const authInfo = (assistantAccess: unknown) => ({ token: "", clientId: "client-1", scopes: [], extra: { assistantAccess } }) as AuthInfo;

describe("assistantAccessOf", () => {
  test("accepts the access of a write connection with its audit data", () => {
    expect(assistantAccessOf(authInfo(stored))).toEqual(stored);
  });

  test("accepts a connection that has no agent name and returns to this device", () => {
    const access = assistantAccessOf(authInfo({ ...stored, agentName: null, returnTarget: { kind: "this_device" } }));
    expect(access.agentName).toBeNull();
    expect(access.returnTarget).toEqual({ kind: "this_device" });
  });

  test("refuses an access without its audit data, with an unknown scope or an extra field", () => {
    const { oauthClientId: _client, ...withoutClient } = stored;
    void _client;
    expect(() => assistantAccessOf(authInfo(withoutClient))).toThrow("missing");
    expect(() => assistantAccessOf(authInfo({ ...stored, scopes: ["products:delete"] }))).toThrow();
    expect(() => assistantAccessOf(authInfo({ ...stored, extra: 1 }))).toThrow();
    expect(() => assistantAccessOf(authInfo({ ...stored, returnTarget: { kind: "web" } }))).toThrow();
  });
});

describe("a write call from a read-only connection", () => {
  const readOnlyAccess: AssistantAccess = {
    companyId: ownerAccess.companyId, userId: ownerAccess.userId, connectionId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0001" as AssistantConnectionId, ...auditAccessData,
    scopes: ["orders:read", "products:read", "product_photos:read"], lastUsedAt: null,
  };
  const run = vi.fn(async () => ok({ output: { total: 1 }, empty: false }));
  const writeModule: ToolModule = {
    scopes: ["products:read", "product_photos:read", "products:write"], access: "write", instructions: "Las herramientas de escritura de prueba cambian datos.",
    failureMessage: "El cambio no se pudo guardar. No se aplicó nada.", answerFailureMessage: "El cambio se guardó, pero no se pudo preparar la respuesta.",
    tools: [{
      name: "crear_de_prueba", title: "Crear de prueba", description: "Crea un registro de prueba y devuelve su total.",
      inputSchema: z.strictObject({}), outputSchema: z.strictObject({ total: z.number() }), sampleOutputs: [{ total: 1 }], run,
    }],
  };
  const servers: { close: () => void }[] = [];
  afterEach(() => { servers.splice(0).forEach((server) => server.close()); vi.restoreAllMocks(); run.mockClear(); });

  async function post(body: unknown) {
    const registry = createToolRegistry({
      modules: [writeModule], toolCallLimit: 60, writeLimit: 20, now: Date.now,
      answer: { allowCall: () => ({ allowed: true }), allowWrite: () => ({ allowed: true }), touchConnection: async () => ok(null), clock: () => new Date() },
    });
    const app = express();
    app.use(mcpRoutes({
      verifyToken: async () => ok({ userId: ownerAccess.userId, oauthClientId: clientId, scopes: readOnlyAccess.scopes as never, expiresAt: Date.now() + 60_000 }),
      allowRequest: () => ({ allowed: true }), resolveAccess: async () => ok(readOnlyAccess), inTenant: (_company, work) => work(),
      createServer: registry.createServer, writeToolScopes: registry.writeToolScopes, resourceUrl: "https://core.test/mcp", resourceMetadataUrl: "https://core.test/.well-known/oauth-protected-resource/mcp",
    }));
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    servers.push(server);
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, {
      method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer t" }, body: JSON.stringify(body),
    });
    return response.json() as Promise<{ id: unknown; result: { isError: boolean; content: { text: string }[] } }>;
  }

  test("answers the permission text to a write call from a read-only connection", async () => {
    const info = vi.spyOn(log, "info");
    const answer = await post({ jsonrpc: "2.0", id: "call-7", method: "tools/call", params: { name: "crear_de_prueba", arguments: {} } });
    expect(answer.id).toBe("call-7");
    expect(answer.result.isError).toBe(true);
    expect(answer.result.content).toEqual([{ type: "text", text: readOnlyWriteMessage }]);
    expect(run).not.toHaveBeenCalled();
    const called = info.mock.calls.map(([fields]) => fields as { event?: string; outcome?: string; tool?: string }).filter((fields) => fields.event === "assistant_tool_called");
    expect(called).toEqual([expect.objectContaining({ tool: "crear_de_prueba", outcome: "not_permitted" })]);
  });
});
