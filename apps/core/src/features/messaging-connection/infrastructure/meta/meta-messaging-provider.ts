import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { MessagingProvider, MessagingProviderError } from "@core/src/features/messaging-connection/application/messaging-provider";
import type { MetaEnv } from "@core/src/features/messaging-connection/infrastructure/meta/meta-env";
import { failureOf, grantedAccessOf, invalidAnswer, numberPageOf, providerNumberOf, subscriptionOf } from "@core/src/features/messaging-connection/infrastructure/meta/meta-mapping";

const numbersPerPage = 100;
const maxPages = 10;

export type MetaConfig = Pick<MetaEnv, "apiUrl" | "apiVersion" | "timeoutMs"> & Readonly<{ appId: string; appSecret: string }>;

type Call = Readonly<{ method: "GET" | "POST"; path: string; query?: Record<string, string>; accessToken?: string; signal: AbortSignal }>;

/** Adapter for Meta's Graph API. Never logs or returns the secret, the access or the code. No call is retried. */
export function createMetaMessagingProvider(config: MetaConfig, now: () => Date = () => new Date()): MessagingProvider {
  const deadline = () => AbortSignal.timeout(config.timeoutMs);

  async function call({ method, path, query, accessToken, signal }: Call): Promise<Result<unknown, MessagingProviderError>> {
    const url = new URL(`${config.apiUrl}/${config.apiVersion}/${path}`);
    for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value);
    try {
      const headers: Record<string, string> = accessToken === undefined ? {} : { authorization: `Bearer ${accessToken}` };
      const response = await fetch(url, { method, headers, redirect: "error", signal });
      const text = await response.text();
      let body: unknown = null;
      try { body = JSON.parse(text); } catch { body = null; }
      return response.ok ? ok(body) : err(failureOf(response.status, body));
    } catch {
      return err({ code: "PROVIDER_UNAVAILABLE", message: "The provider is not available." });
    }
  }

  /** Whether the account holds the number id, reading its pages until it is found. */
  async function accountHolds(externalAccountId: string, externalNumberId: string, accessToken: string, signal: AbortSignal): Promise<Result<boolean, MessagingProviderError>> {
    let after: string | null = null;
    for (let page = 0; page < maxPages; page += 1) {
      const answer: Result<unknown, MessagingProviderError> = await call({
        method: "GET", path: `${encodeURIComponent(externalAccountId)}/phone_numbers`, accessToken, signal,
        query: { fields: "id", limit: String(numbersPerPage), ...after === null ? {} : { after } },
      });
      if (!answer.success) return answer;
      const read = numberPageOf(answer.data);
      if (!read.success) return read;
      if (read.data.ids.includes(externalNumberId)) return ok(true);
      if (read.data.after === null) return ok(false);
      after = read.data.after;
    }
    return err(invalidAnswer());
  }

  return {
    async exchangeCode(code) {
      const answer = await call({ method: "GET", path: "oauth/access_token", query: { client_id: config.appId, client_secret: config.appSecret, code }, signal: deadline() });
      return answer.success ? grantedAccessOf(answer.data, now()) : answer;
    },
    async readNumber({ externalAccountId, externalNumberId, accessToken }) {
      // One time limit for the two calls and every page: slow pages in a row would hold the seller's request for minutes.
      const signal = deadline();
      const [details, held] = await Promise.all([
        call({ method: "GET", path: encodeURIComponent(externalNumberId), query: { fields: "display_phone_number,is_on_biz_app" }, accessToken, signal }),
        accountHolds(externalAccountId, externalNumberId, accessToken, signal),
      ]);
      const number = details.success ? providerNumberOf(details.data) : details;
      // An unreadable answer about the number stays an error. A number the account does not hold is refused even when Meta will not show it.
      if (details.success && !number.success) return number;
      if (held.success && !held.data) return ok(null);
      if (!number.success) return number;
      if (!held.success) return held;
      return ok(number.data);
    },
    async subscribeToNotices({ externalAccountId, accessToken }) {
      const answer = await call({ method: "POST", path: `${encodeURIComponent(externalAccountId)}/subscribed_apps`, accessToken, signal: deadline() });
      return answer.success ? subscriptionOf(answer.data) : answer;
    },
  };
}

const unconfigured = async () => err({ code: "PROVIDER_UNCONFIGURED", message: "The messaging provider is not configured." } as const);

/** The adapter when the app is configured; otherwise every operation answers «unconfigured». */
export function configuredMessagingProvider(env: MetaEnv): MessagingProvider {
  const { appId, appSecret } = env;
  return appId === null || appSecret === null
    ? { exchangeCode: unconfigured, readNumber: unconfigured, subscribeToNotices: unconfigured }
    : createMetaMessagingProvider({ ...env, appId, appSecret });
}
