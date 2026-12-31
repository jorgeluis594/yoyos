import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A scripted Graph API for integration and E2E tests only; CI never reaches Meta. It answers as Meta documents, not as the adapter would like:
 * one number without `+` and with `is_on_biz_app`, the account's list without `is_on_biz_app` and in pages.
 */
export type FakeMetaRequest = Readonly<{ method: string; path: string; query: Readonly<Record<string, string>>; authorization: string | null }>;
/** What an endpoint does instead of its normal answer. */
export type FakeBehavior = Readonly<{ kind: "status"; status: number; body?: unknown }> | Readonly<{ kind: "hang" }>;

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
    /** Other numbers of the account listed before this one. */
    numbersBefore: string[];
    pageSize: number;
    override: (request: FakeMetaRequest) => FakeBehavior | null;
  };
  /** The access tokens issued so far. */
  accessTokens: string[];
  reset: () => void;
  close: () => Promise<void>;
}>;

const initialScript = (): FakeMeta["script"] => ({
  accountId: "900100200", numberId: "700800900", displayPhoneNumber: "51900000100", isOnBizApp: true,
  numbersBefore: ["700800001"], pageSize: 1, override: () => null,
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

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fake");
    const recorded: FakeMetaRequest = {
      method: request.method ?? "GET", path: url.pathname, query: Object.fromEntries(url.searchParams), authorization: request.headers.authorization ?? null,
    };
    requests.push(recorded);
    const { script } = state;
    const behavior = script.override(recorded);
    if (behavior?.kind === "hang") return;
    if (behavior) return send(response, behavior.status, behavior.body ?? graphError(1, "Scripted failure"));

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
