import express, { Router, type NextFunction, type Request, type Response } from "express";
import { createMcpHandler, type AuthInfo, type McpServer } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { z } from "zod";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { bindCompanyToRequest, log } from "@core/src/shared/infrastructure/logger";
import type { LimiterDecision } from "@core/src/shared/application/limiter-decision";
import { grantableScopes, type AssistantScope } from "@core/src/features/assistants/domain/scopes";
import type { AgentName, AssistantConnectionId, OAuthClientId } from "@core/src/features/assistants/domain/assistant-connection";
import { readOnlyWriteMessage } from "@core/src/features/assistants/presentation/tools/product-writes-texts";
import type { AssistantAccess, AssistantTokenError, RefusalReason, ResolveAssistantAccessError, VerifiedAssistantToken, VerifiedToken } from "@core/src/features/assistants/application/resolve-assistant-access";

type AccessRefusal = "missing_token" | "invalid_token" | "request_limit" | RefusalReason;

export type McpRoutesDependencies = Readonly<{
  verifyToken: (token: string) => Promise<Result<VerifiedToken, AssistantTokenError>>;
  /** Coarse limit per (account, client), checked before any database read. */
  allowRequest: (key: string) => LimiterDecision;
  resolveAccess: (token: VerifiedAssistantToken) => Promise<Result<AssistantAccess, ResolveAssistantAccessError>>;
  inTenant: <T>(companyId: CompanyId, work: () => T) => T;
  createServer: (access: AssistantAccess) => McpServer;
  /** The scopes each write tool needs, by tool name (from the registry). */
  writeToolScopes: ReadonlyMap<string, readonly AssistantScope[]>;
  resourceUrl: string;
  resourceMetadataUrl: string;
}>;

const assistantAccessSchema = z.strictObject({
  companyId: z.uuid(), userId: z.string().min(1), connectionId: z.uuid(),
  scopes: z.array(z.enum(grantableScopes)), lastUsedAt: z.date().nullable(),
  oauthClientId: z.string().min(1), agentName: z.string().min(1).nullable(),
  returnTarget: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("web"), domain: z.string().min(1) }), z.strictObject({ kind: z.literal("this_device") })]),
  authorizedByUserId: z.string().min(1),
});

/** The access the route stored in `authInfo.extra`, checked again here so the server factory needs no cast. */
export function assistantAccessOf(authInfo: AuthInfo | undefined): AssistantAccess {
  const parsed = assistantAccessSchema.safeParse(authInfo?.extra?.assistantAccess);
  if (!parsed.success) {
    log.error({ event: "assistant_access_missing", errorCode: "INVALID_STATE" }, "assistant_access_missing");
    throw new Error("Assistant access is missing from the request");
  }
  return { ...parsed.data, companyId: parsed.data.companyId as CompanyId, userId: parsed.data.userId as UserId, connectionId: parsed.data.connectionId as AssistantConnectionId,
    oauthClientId: parsed.data.oauthClientId as OAuthClientId, agentName: parsed.data.agentName as AgentName | null, authorizedByUserId: parsed.data.authorizedByUserId as UserId };
}

const bearer = /^Bearer ([^\s]+)$/i;

export function mcpRoutes(deps: McpRoutesDependencies): Router {
  const handler = toNodeHandler(
    createMcpHandler(
      (context) => deps.createServer(assistantAccessOf(context.authInfo)),
      // No stateless streams: every call is an independent read, and a listen subscription would hold a connection open for nothing.
      { maxSubscriptions: 0, onerror: (error) => log.warn({ event: "mcp_handler_error", err: error }, "mcp_handler_error") },
    ),
    { onerror: (error) => log.error({ event: "mcp_adapter_failed", err: error }, "mcp_adapter_failed") },
  );

  function refuse(response: Response, status: 401 | 429 | 503, reason: AccessRefusal, fields: Readonly<{ oauthClientId?: string; userId?: string; companyId?: string; retryAfterSeconds?: number }> = {}) {
    response.set("Cache-Control", "no-store");
    if (status === 401) {
      log.info({ event: "assistant_access_refused", reason, oauthClientId: fields.oauthClientId, userId: fields.userId, companyId: fields.companyId }, "assistant_access_refused");
      return response.status(401).set("WWW-Authenticate", `Bearer error="invalid_token", resource_metadata="${deps.resourceMetadataUrl}"`)
        .json({ error: "invalid_token", error_description: "A valid access token for this connection is required" });
    }
    if (status === 429) {
      log.info({ event: "assistant_access_refused", reason, oauthClientId: fields.oauthClientId, userId: fields.userId }, "assistant_access_refused");
      return response.status(429).set("Retry-After", String(fields.retryAfterSeconds ?? 60))
        .json({ error: "rate_limited", error_description: "Too many requests", retry_after_seconds: fields.retryAfterSeconds });
    }
    return response.status(503).json({ error: "temporarily_unavailable" });
  }

  /**
   * A `tools/call` that names a write tool the connection is not offered is answered here with the permission text, before the SDK would
   * answer «unknown tool»; any other unknown tool keeps the SDK's answer. The body is the one `express.json` already parsed.
   * A batch (an array) is not part of the protocol revision this server speaks, so it goes to the transport as is.
   */
  function writeCallRefusal(body: unknown, access: AssistantAccess): Readonly<{ tool: string; id: string | number | null }> | null {
    if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
    const message = body as { method?: unknown; id?: unknown; params?: { name?: unknown } };
    if (message.method !== "tools/call" || typeof message.params?.name !== "string") return null;
    const needed = deps.writeToolScopes.get(message.params.name);
    if (needed === undefined || needed.every((scope) => access.scopes.includes(scope))) return null;
    return { tool: message.params.name, id: typeof message.id === "string" || typeof message.id === "number" ? message.id : null };
  }

  const router = Router();
  // The MCP bearer never goes through the `/api` chain, and this route never reads cookies.
  router.use("/mcp", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
  router.post("/mcp", async (request: Request, response: Response, next: NextFunction) => {
    try {
      const match = request.get("authorization")?.match(bearer);
      if (!match) return refuse(response, 401, "missing_token");
      const verified = await deps.verifyToken(match[1]);
      if (!verified.success) {
        return verified.error.code === "INVALID_TOKEN" ? refuse(response, 401, "invalid_token") : refuse(response, 503, "invalid_token");
      }
      const token = verified.data;
      const decision = deps.allowRequest(`${token.userId}:${token.oauthClientId}`);
      if (!decision.allowed) return refuse(response, 429, "request_limit", { oauthClientId: token.oauthClientId, userId: token.userId, retryAfterSeconds: decision.retryAfterSeconds });
      response.locals.assistantToken = token;
      return next();
    } catch (cause) {
      return next(cause);
    }
  }, express.json({ limit: "100kb" }), async (request: Request, response: Response, next: NextFunction) => {
    try {
      const token = response.locals.assistantToken as VerifiedToken;
      const resolved = await deps.resolveAccess(token);
      if (!resolved.success) {
        if (resolved.error.code === "PERSISTENCE_UNAVAILABLE") return refuse(response, 503, "invalid_token");
        return refuse(response, 401, resolved.error.reason, { oauthClientId: token.oauthClientId, userId: token.userId, companyId: resolved.error.companyId });
      }
      const access = resolved.data;
      bindCompanyToRequest(access.companyId);
      const authInfo: AuthInfo = {
        token: "", clientId: token.oauthClientId, scopes: [...access.scopes], expiresAt: token.expiresAt, resource: new URL(deps.resourceUrl),
        extra: { assistantAccess: access },
      };
      const refused = writeCallRefusal(request.body, access);
      if (refused !== null) {
        log.info({ event: "assistant_tool_called", companyId: access.companyId, connectionId: access.connectionId, tool: refused.tool, outcome: "not_permitted", durationMs: 0 }, "assistant_tool_called");
        return response.json({ jsonrpc: "2.0", id: refused.id, result: { isError: true, content: [{ type: "text", text: readOnlyWriteMessage }] } });
      }
      return await deps.inTenant(access.companyId, () => handler(Object.assign(request, { auth: authInfo }), response, request.body));
    } catch (cause) {
      return next(cause);
    }
  });
  // GET and DELETE are 2025 session operations: this server has no sessions or streams, so the handler answers 405 itself.
  router.all("/mcp", (request, response) => handler(request, response));
  router.use("/mcp", (error: unknown, _request: Request, response: Response, next: NextFunction) => {
    if (typeof error === "object" && error !== null && "type" in error && error.type === "entity.too.large")
      return response.status(413).json({ jsonrpc: "2.0", error: { code: -32600, message: "Request exceeds 100 kB" }, id: null });
    if (error instanceof SyntaxError && "body" in error)
      return response.status(400).json({ jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null });
    if (response.headersSent) return next(error);
    log.error({ event: "mcp_unhandled_error", err: error }, "mcp_unhandled_error");
    return response.status(500).json({ error: "internal_error" });
  });
  return router;
}
