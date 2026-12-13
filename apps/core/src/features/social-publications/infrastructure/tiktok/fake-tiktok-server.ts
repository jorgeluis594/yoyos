import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A scripted TikTok HTTP server for integration and E2E tests only; CI never reaches a real TikTok host.
 * It serves the authorize page (`/v2/auth/authorize/`, which redirects back at once), `/v2/oauth/token/`, `/v2/oauth/revoke/`, `/v2/user/info/` and `/v2/video/list/`
 * with the shapes of TikTok's documentation. Tokens rotate like the real ones: a refresh invalidates the previous refresh token.
 */
export type FakeVideo = Readonly<{ id: string; create_time: number; duration: number; view_count: number; share_count: number }>;
export type FakeRequest = Readonly<{
  method: string;
  path: string;
  query: Readonly<Record<string, string>>;
  authorization: string | null;
  /** Parsed JSON, or the decoded form fields. */
  body: unknown;
  /** `performance.now()` when the request arrived. */
  at: number;
}>;
/** What an endpoint does instead of its normal answer. */
export type Behavior =
  | Readonly<{ kind: "status"; status: number; body?: unknown; headers?: Readonly<Record<string, string>> }>
  | Readonly<{ kind: "hang" }>
  | Readonly<{ kind: "cut" }>;

export const fakeCredentials = { clientKey: "fake-client-key", clientSecret: "fake-client-secret" } as const;

export type FakeTikTok = Readonly<{
  /** The value of TIKTOK_API_URL. */
  url: string;
  /** The value of TIKTOK_AUTH_URL. */
  authUrl: string;
  requests: FakeRequest[];
  /** The account's public videos; the list endpoint serves them newest first. */
  videos: FakeVideo[];
  script: {
    openId: string;
    displayName: string;
    /** What the authorize page does: grant everything, grant without `video.list`, or deny (`access_denied`). */
    authorize: "grant" | "partial" | "deny";
    /** Returns a behavior to answer instead of the normal one, or null. */
    override: (request: FakeRequest) => Behavior | null;
  };
  /** The tokens that currently work. */
  validAccessTokens: Set<string>;
  validRefreshTokens: Set<string>;
  /** Drops requests, tokens, videos and the script. */
  reset: () => void;
  close: () => Promise<void>;
}>;

/** `count` videos, newest first by index 0, one hour apart, ids `video-0001`…, each with distinct counts. */
export function scriptedVideos(count: number, newestCreateTime = 1_764_000_000): FakeVideo[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `video-${String(index + 1).padStart(4, "0")}`, create_time: newestCreateTime - index * 3600, duration: 15 + index, view_count: 1000 + index, share_count: index,
  }));
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  if (text === "") return null;
  if ((request.headers["content-type"] ?? "").includes("application/json")) return JSON.parse(text) as unknown;
  return Object.fromEntries(new URLSearchParams(text));
}

const send = (response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify(body));
};
const apiError = (code: string, message = code) => ({ data: {}, error: { code, message, log_id: "fake-log-id" } });
const apiOk = (data: unknown) => ({ data, error: { code: "ok", message: "", log_id: "fake-log-id" } });

export async function startFakeTikTokServer(options: Readonly<{ port?: number }> = {}): Promise<FakeTikTok> {
  const requests: FakeRequest[] = [];
  const validAccessTokens = new Set<string>();
  const validRefreshTokens = new Set<string>();
  let counter = 0;
  const fake = { videos: [] as FakeVideo[], script: { openId: "fake-open-id", displayName: "Tienda Fake", authorize: "grant" as const, override: () => null } as FakeTikTok["script"] };

  const grant = (scope: string) => {
    counter += 1;
    const accessToken = `fake-access-${counter}`;
    const refreshToken = `fake-refresh-${counter}`;
    validAccessTokens.add(accessToken);
    validRefreshTokens.add(refreshToken);
    return { access_token: accessToken, expires_in: 86_400, refresh_token: refreshToken, refresh_expires_in: 31_536_000, open_id: fake.script.openId, scope, token_type: "Bearer" };
  };
  const credentialsOk = (body: unknown) => {
    const fields = (body ?? {}) as Record<string, string>;
    return fields.client_key === fakeCredentials.clientKey && fields.client_secret === fakeCredentials.clientSecret;
  };
  const bearerOk = (request: FakeRequest) => request.authorization !== null && validAccessTokens.has(request.authorization.replace(/^Bearer /, ""));

  async function handle(raw: IncomingMessage, response: ServerResponse): Promise<void> {
    const arrivedAt = performance.now();
    const url = new URL(raw.url ?? "/", "http://fake");
    const request: FakeRequest = {
      method: raw.method ?? "GET", path: url.pathname, query: Object.fromEntries(url.searchParams), authorization: raw.headers.authorization ?? null,
      body: await readBody(raw), at: arrivedAt,
    };
    requests.push(request);
    const behavior = fake.script.override(request);
    if (behavior?.kind === "hang") return;
    if (behavior?.kind === "cut") { raw.socket.destroy(); return; }
    if (behavior?.kind === "status") { send(response, behavior.status, behavior.body ?? {}, behavior.headers); return; }

    if (request.method === "GET" && request.path === "/v2/auth/authorize/") {
      const redirect = request.query.redirect_uri;
      if (!redirect || request.query.client_key !== fakeCredentials.clientKey) { send(response, 400, { error: "invalid_request" }); return; }
      const target = new URL(redirect);
      if (fake.script.authorize === "deny") {
        target.searchParams.set("error", "access_denied");
        target.searchParams.set("error_description", "The user denied the request");
      } else {
        target.searchParams.set("code", fake.script.authorize === "partial" ? "partial-code" : "ok-code");
        target.searchParams.set("scopes", fake.script.authorize === "partial" ? "user.info.basic" : "user.info.basic,video.list");
      }
      target.searchParams.set("state", request.query.state ?? "");
      response.writeHead(302, { location: target.toString() });
      response.end();
      return;
    }
    if (request.method === "POST" && request.path === "/v2/oauth/token/") {
      const fields = request.body as Record<string, string>;
      if (!credentialsOk(fields)) { send(response, 401, { error: "invalid_client", error_description: "Client key or secret is wrong." }); return; }
      if (fields.grant_type === "authorization_code" && (fields.code === "ok-code" || fields.code === "partial-code")) {
        send(response, 200, grant(fields.code === "ok-code" ? "user.info.basic,video.list" : "user.info.basic"));
        return;
      }
      if (fields.grant_type === "refresh_token" && validRefreshTokens.has(fields.refresh_token ?? "")) {
        validRefreshTokens.delete(fields.refresh_token!);
        send(response, 200, grant("user.info.basic,video.list"));
        return;
      }
      send(response, 400, { error: "invalid_grant", error_description: "Authorization code or refresh token is invalid or expired." });
      return;
    }
    if (request.method === "POST" && request.path === "/v2/oauth/revoke/") {
      if (!credentialsOk(request.body)) { send(response, 401, { error: "invalid_client" }); return; }
      const token = (request.body as Record<string, string>).token ?? "";
      validAccessTokens.delete(token);
      validRefreshTokens.delete(token);
      send(response, 200, {});
      return;
    }
    if (request.method === "GET" && request.path === "/v2/user/info/") {
      if (!bearerOk(request)) { send(response, 401, apiError("access_token_invalid", "The access token is invalid or not found in the request.")); return; }
      send(response, 200, apiOk({ user: { open_id: fake.script.openId, display_name: fake.script.displayName } }));
      return;
    }
    if (request.method === "POST" && request.path === "/v2/video/list/") {
      if (!bearerOk(request)) { send(response, 401, apiError("access_token_invalid", "The access token is invalid or not found in the request.")); return; }
      const body = (request.body ?? {}) as { cursor?: number; max_count?: number };
      const maxCount = Math.min(body.max_count ?? 10, 20);
      const newestFirst = [...fake.videos].sort((a, b) => b.create_time - a.create_time);
      const remaining = body.cursor === undefined ? newestFirst : newestFirst.filter((video) => video.create_time * 1000 < body.cursor!);
      const page = remaining.slice(0, maxCount);
      const last = page.at(-1);
      send(response, 200, apiOk({ videos: page, cursor: last ? last.create_time * 1000 : (body.cursor ?? 0), has_more: remaining.length > page.length }));
      return;
    }
    send(response, 404, { error: { code: "not_found", message: "Unknown fake path", log_id: "fake-log-id" } });
  }

  const server = createServer((raw, response) => { handle(raw, response).catch(() => { response.writeHead(500).end(); }); });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const reset = () => {
    requests.length = 0;
    validAccessTokens.clear();
    validRefreshTokens.clear();
    fake.videos.length = 0;
    fake.script.openId = "fake-open-id";
    fake.script.displayName = "Tienda Fake";
    fake.script.authorize = "grant";
    fake.script.override = () => null;
  };

  return {
    url: base, authUrl: `${base}/v2/auth/authorize/`, requests, videos: fake.videos, script: fake.script, validAccessTokens, validRefreshTokens, reset,
    close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}
