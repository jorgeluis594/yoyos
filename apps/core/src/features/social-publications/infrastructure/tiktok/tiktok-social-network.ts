import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { SocialNetwork, SocialNetworkError } from "@core/src/features/social-publications/application/social-network";
import type { TikTokEnv } from "@core/src/features/social-publications/infrastructure/tiktok/tiktok-env";
import { createPacer, type Pacer } from "@core/src/features/social-publications/infrastructure/tiktok/tiktok-pacer";
import { grantedAccessOf, profileOf, tiktokErrorCodeOf, tiktokFailureOf, tiktokScopes, videoFields, videoPageOf, type TikTokAnswer } from "@core/src/features/social-publications/infrastructure/tiktok/tiktok-mapping";

const videosPerPage = 20;
const revokeTimeoutMs = 5_000;

export type TikTokConfig = Pick<TikTokEnv, "redirectUri" | "authUrl" | "apiUrl" | "timeoutMs" | "minCallIntervalMs"> & Readonly<{ clientKey: string; clientSecret: string }>;

let processPacer: Pacer | null = null;
/** The process-wide pacer: every adapter of the process shares it, so the daily run's loops and the web connects count together. */
function sharedPacer(intervalMs: number): Pacer {
  processPacer ??= createPacer(intervalMs);
  processPacer.setInterval(intervalMs);
  return processPacer;
}

type Call = Readonly<{ method: "GET" | "POST"; url: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal; timeoutMs?: number }>;

/** Adapter for TikTok's Login Kit and Display API. Never logs or returns the secret, the tokens or the code. */
export function createTikTokSocialNetwork(config: TikTokConfig, options: Readonly<{ pacer?: Pacer; now?: () => Date }> = {}): SocialNetwork {
  const pacer = options.pacer ?? sharedPacer(config.minCallIntervalMs);
  const now = options.now ?? (() => new Date());
  const unavailable = (): SocialNetworkError => ({ code: "SOCIAL_NETWORK_UNAVAILABLE", message: "The social network is not available." });

  /** One paced call. The deadline starts when the call's slot comes. Never throws; a non-2xx or error body is a mapped failure. */
  async function call({ method, url, headers, body, signal, timeoutMs }: Call): Promise<Result<unknown, SocialNetworkError>> {
    const caller = signal ?? new AbortController().signal;
    if (!(await pacer.acquire(caller))) return err(unavailable());
    const deadline = AbortSignal.timeout(timeoutMs ?? config.timeoutMs);
    try {
      const response = await fetch(url, { method, headers, body, redirect: "error", signal: AbortSignal.any([caller, deadline]) });
      const text = await response.text();
      let parsed: unknown = null;
      try { parsed = JSON.parse(text); } catch { parsed = null; }
      const answer: TikTokAnswer = { status: response.status, body: parsed, retryAfter: response.headers.get("retry-after") };
      if (response.status === 429 || tiktokErrorCodeOf(parsed) !== null || response.status < 200 || response.status >= 300) {
        const failure = tiktokFailureOf(answer);
        if (failure.code === "SOCIAL_NETWORK_RATE_LIMITED" && failure.retryAfterSeconds !== undefined) pacer.delayNextSlot(failure.retryAfterSeconds * 1000);
        return err(failure);
      }
      return ok(parsed);
    } catch {
      return err(unavailable());
    }
  }

  const form = (values: Record<string, string>) => ({
    headers: { "content-type": "application/x-www-form-urlencoded", "cache-control": "no-cache" },
    body: new URLSearchParams(values).toString(),
  });
  const credentials = { client_key: config.clientKey, client_secret: config.clientSecret };
  const bearer = (accessToken: string) => ({ authorization: `Bearer ${accessToken}` });
  const flatMap = <T, U>(result: Result<T, SocialNetworkError>, next: (value: T) => Result<U, SocialNetworkError>): Result<U, SocialNetworkError> => result.success ? next(result.data) : result;

  return {
    authorizationUrl(state) {
      const url = new URL(config.authUrl);
      url.searchParams.set("client_key", config.clientKey);
      url.searchParams.set("scope", tiktokScopes.join(","));
      url.searchParams.set("response_type", "code");
      url.searchParams.set("redirect_uri", config.redirectUri);
      url.searchParams.set("state", state);
      return ok(url);
    },
    async exchangeCode(code) {
      const answer = await call({ method: "POST", url: `${config.apiUrl}/v2/oauth/token/`, ...form({ ...credentials, code, grant_type: "authorization_code", redirect_uri: config.redirectUri }) });
      return flatMap(answer, (body) => grantedAccessOf(body, now()));
    },
    async refreshAccess(refreshToken, signal) {
      const answer = await call({ method: "POST", url: `${config.apiUrl}/v2/oauth/token/`, signal, ...form({ ...credentials, grant_type: "refresh_token", refresh_token: refreshToken }) });
      return flatMap(answer, (body) => grantedAccessOf(body, now()));
    },
    async readProfile(accessToken) {
      const answer = await call({ method: "GET", url: `${config.apiUrl}/v2/user/info/?fields=open_id,display_name`, headers: bearer(accessToken) });
      return flatMap(answer, profileOf);
    },
    async listVideos(accessToken, cursor, signal) {
      const answer = await call({
        method: "POST", url: `${config.apiUrl}/v2/video/list/?fields=${videoFields}`, signal,
        headers: { ...bearer(accessToken), "content-type": "application/json" },
        body: JSON.stringify({ ...cursor === null ? {} : { cursor }, max_count: videosPerPage }),
      });
      return flatMap(answer, videoPageOf);
    },
    async revokeAccess(accessToken) {
      const answer = await call({ method: "POST", url: `${config.apiUrl}/v2/oauth/revoke/`, timeoutMs: Math.min(revokeTimeoutMs, config.timeoutMs), ...form({ ...credentials, token: accessToken }) });
      return answer.success ? ok(undefined) : answer;
    },
  };
}
