import { describe, expect, test } from "vitest";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { assistantAccessOf } from "@core/src/features/assistants/presentation/mcp-routes";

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
