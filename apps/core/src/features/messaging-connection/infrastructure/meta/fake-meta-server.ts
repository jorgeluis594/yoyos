import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A scripted Graph API for integration and E2E tests only; CI never reaches Meta. It answers as Meta documents, not as the adapter would like:
 * one number without `+` and with `is_on_biz_app`, the account's list without `is_on_biz_app` and in pages.
 */
export type FakeMetaRequest = Readonly<{ method: string; path: string; query: Readonly<Record<string, string>>; authorization: string | null; body?: unknown }>;
/** What an endpoint does instead of its normal answer. */
export type FakeBehavior = Readonly<{ kind: "status"; status: number; body?: unknown }> | Readonly<{ kind: "hang" }>
  /** Answers as normally, but only once `until` resolves. */
  | Readonly<{ kind: "hold"; until: Promise<unknown> }>;

export const fakeMetaCredentials = { appId: "100200300", appSecret: "fake-app-secret", configurationId: "400500600" } as const;

export type FakeMeta = Readonly<{
  /** The value of META_API_URL. */
  url: string;
  requests: FakeMetaRequest[];
  script: {
    accountId: string;
    numberId: string;
    displayPhoneNumber: string;
    /** `null` leaves the field out of the answer. */
    isOnBizApp: boolean | null;
    /** The account's numeric time zone; 103 is Lima. `null` leaves the field out. */
    timeZoneId: string | null;
    /** Other numbers of the account listed before this one. */
    numbersBefore: string[];
    pageSize: number;
    override: (request: FakeMetaRequest) => FakeBehavior | null;
    /** The photos that can be brought, by media id. */
    media: Record<string, Readonly<{ bytes: Uint8Array; mimeType: string }>>;
  };
  /** The access tokens issued so far. */
  accessTokens: string[];
  reset: () => void;
  close: () => Promise<void>;
}>;

const initialScript = (): FakeMeta["script"] => ({
  accountId: "900100200", numberId: "700800900", displayPhoneNumber: "51900000100", isOnBizApp: true,
  numbersBefore: ["700800001"], timeZoneId: "103", pageSize: 1, override: () => null, media: {},
});

const send = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
};
const graphError = (code: number, message: string) => ({ error: { message, type: "OAuthException", code, fbtrace_id: "fake-trace" } });

export async function startFakeMetaServer(options: Readonly<{ port?: number }> = {}): Promise<FakeMeta> {
  const requests: FakeMetaRequest[] = [];
  const accessTokens: string[] = [];
  const state = { script: initialScript() };
  let counter = 0;

  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const sent = Buffer.concat(chunks).toString("utf8");
    const url = new URL(request.url ?? "/", "http://fake");
    const recorded: FakeMetaRequest = {
      method: request.method ?? "GET", path: url.pathname, query: Object.fromEntries(url.searchParams), authorization: request.headers.authorization ?? null,
      ...sent && request.headers["content-type"] === "application/json" ? { body: JSON.parse(sent) as unknown } : {},
    };
    requests.push(recorded);
    const { script } = state;
    const behavior = script.override(recorded);
    if (behavior?.kind === "hang") return;
    if (behavior?.kind === "hold") await behavior.until;
    else if (behavior) return send(response, behavior.status, behavior.body ?? graphError(1, "Scripted failure"));

    const path = url.pathname.replace(/^\/v\d+\.\d+\//, "");
    if (path === "oauth/access_token") {
      if (recorded.query.client_id !== fakeMetaCredentials.appId || recorded.query.client_secret !== fakeMetaCredentials.appSecret || !recorded.query.code) return send(response, 400, graphError(100, "Invalid code"));
      counter += 1;
      accessTokens.push(`fake-meta-access-${counter}`);
      return send(response, 200, { access_token: accessTokens.at(-1), token_type: "bearer" });
    }
    if (!accessTokens.some((token) => recorded.authorization === `Bearer ${token}`)) return send(response, 401, graphError(190, "Invalid access token"));
    if (path === script.numberId) {
      return send(response, 200, { display_phone_number: script.displayPhoneNumber, ...script.isOnBizApp === null ? {} : { is_on_biz_app: script.isOnBizApp }, id: script.numberId });
    }
    if (path === script.accountId && recorded.method === "GET") {
      return send(response, 200, { ...script.timeZoneId === null ? {} : { timezone_id: script.timeZoneId }, id: script.accountId });
    }
    if (path === `${script.numberId}/messages` && recorded.method === "POST") {
      counter += 1;
      const { to, recipient } = recorded.body as { to?: string; recipient?: string };
      return send(response, 200, { messaging_product: "whatsapp", contacts: [to === undefined ? { input: recipient, user_id: recipient } : { input: to, wa_id: to.replace("+", "") }],
        messages: [{ id: `wamid.fake-${counter}` }] });
    }
    if (path === `${script.accountId}/phone_numbers`) {
      const ids = [...script.numbersBefore, script.numberId];
      const start = Number(recorded.query.after ?? "0");
      const end = start + script.pageSize;
      return send(response, 200, {
        data: ids.slice(start, end).map((id) => ({ id })),
        paging: { cursors: { before: String(start), after: String(end) }, ...end < ids.length ? { next: `${url.origin}${url.pathname}?after=${end}` } : {} },
      });
    }
    if (path === `${script.accountId}/subscribed_apps` && recorded.method === "POST") return send(response, 200, { success: true });
    if (path === `${script.numberId}/smb_app_data` && recorded.method === "POST") return send(response, 200, { messaging_product: "whatsapp", request_id: "fake-request" });
    // The download address is outside the versioned API, as Meta's is on another host.
    if (path.startsWith("/media-download/")) {
      const file = script.media[path.slice("/media-download/".length)];
      if (!file) return send(response, 404, graphError(100, "Media not found"));
      response.writeHead(200, { "content-type": file.mimeType });
      return void response.end(file.bytes);
    }
    if (path in script.media) {
      return send(response, 200, { messaging_product: "whatsapp", url: `http://${request.headers.host}/media-download/${path}`, mime_type: script.media[path].mimeType, id: path });
    }
    return send(response, 400, graphError(100, "Unsupported request"));
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, "127.0.0.1", resolve));

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    accessTokens,
    get script() { return state.script; },
    reset() {
      requests.length = 0;
      accessTokens.length = 0;
      state.script = initialScript();
    },
    close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}
