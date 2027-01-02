import { imageUploadLimits } from "@shared/contracts/images";
import { err, ok } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import type { Result } from "@shared/result";
import type { MessagingDelivery, MessagingMedia, MessagingProvider, MessagingProviderError, MessagingSync } from "@core/src/features/messaging-connection/application/messaging-provider";
import { bodyOf, postedMessageOf } from "@core/src/features/messaging-connection/infrastructure/meta/send-message";
import { timeZoneOf } from "@core/src/features/messaging-connection/infrastructure/meta/time-zones";
import type { MetaEnv } from "@core/src/features/messaging-connection/infrastructure/meta/meta-env";
import { failureOf, grantedAccessOf, invalidAnswer, isAlreadyRequested, mediaOf, numberPageOf, providerNumberOf, subscriptionOf, syncRequestedOf } from "@core/src/features/messaging-connection/infrastructure/meta/meta-mapping";

const numbersPerPage = 100;
const maxPages = 10;
/** Twice the largest audio WhatsApp accepts (16 MB), so none it delivers is refused here. */
const maxAudioBytes = 32 * 1024 * 1024;

type ApiConfig = Pick<MetaEnv, "apiUrl" | "apiVersion" | "timeoutMs">;
export type MetaConfig = ApiConfig & Readonly<{ appId: string; appSecret: string }>;

type Call = Readonly<{ method: "GET" | "POST"; path: string; query?: Record<string, string>; body?: Readonly<Record<string, unknown>>; accessToken?: string; signal: AbortSignal }>;

const bearer = (accessToken: string | undefined): Record<string, string> => accessToken === undefined ? {} : { authorization: `Bearer ${accessToken}` };
const unavailable = () => err({ code: "PROVIDER_UNAVAILABLE", message: "The provider is not available." } as const);
const photoGone = () => err({ code: "PHOTO_GONE", message: "The provider no longer has the file." } as const);
const tooLarge = () => err({ code: "IMAGE_TOO_LARGE", message: "The file is over its size limit." } as const);

/** One request to the Graph API. `status` is that of a refusal, or `null` when there was no answer. */
function graphCaller(config: ApiConfig) {
  return async function call({ method, path, query, body, accessToken, signal }: Call):
  Promise<Result<unknown, MessagingProviderError & Readonly<{ status: number | null; answer?: unknown }>>> {
    const url = new URL(`${config.apiUrl}/${config.apiVersion}/${path}`);
    for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value);
    try {
      const headers = { ...bearer(accessToken), ...body === undefined ? {} : { "content-type": "application/json" } };
      const response = await fetch(url, { method, headers, redirect: "error", signal, ...body === undefined ? {} : { body: JSON.stringify(body) } });
      const text = await response.text();
      let answer: unknown = null;
      try { answer = JSON.parse(text); } catch { answer = null; }
      return response.ok ? ok(answer) : err({ ...failureOf(response.status, answer), status: response.status, answer });
    } catch {
      return err({ code: "PROVIDER_UNAVAILABLE", message: "The provider is not available.", status: null });
    }
  };
}

const withoutStatus = ({ code, message, providerErrorCode }: MessagingProviderError): MessagingProviderError =>
  ({ code, message, ...providerErrorCode === undefined ? {} : { providerErrorCode } });

/** Adapter for Meta's Graph API. Never logs or returns the secret, the access or the code. No call is retried. */
export function createMetaMessagingProvider(config: MetaConfig, now: () => Date = () => new Date()): MessagingProvider {
  const deadline = () => AbortSignal.timeout(config.timeoutMs);

  const graph = graphCaller(config);
  const call = async (request: Call): Promise<Result<unknown, MessagingProviderError>> => {
    const answer = await graph(request);
    return answer.success ? answer : err(withoutStatus(answer.error));
  };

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

/** What needs only a business's access, so the worker runs it without the app's credentials. */
export function createMetaAccessOperations(config: ApiConfig): MessagingSync & MessagingMedia & MessagingDelivery {
  const call = graphCaller(config);

  async function requestSync(externalNumberId: string, accessToken: string, syncType: "smb_app_state_sync" | "history") {
    const answer = await call({ method: "POST", path: `${encodeURIComponent(externalNumberId)}/smb_app_data`, accessToken,
      body: { messaging_product: "whatsapp", sync_type: syncType }, signal: AbortSignal.timeout(config.timeoutMs) });
    if (answer.success) return syncRequestedOf(answer.data);
    return isAlreadyRequested(answer.error) ? ok(null) : err(withoutStatus(answer.error));
  }

  /** The access goes only over `https`, or to the configured API itself. */
  const mayReceiveAccess = (url: URL) => url.protocol === "https:" || url.origin === new URL(config.apiUrl).origin;

  /** The bytes, stopping as soon as they pass the limit. */
  async function limitedBytes(response: Response, maxBytes: number): Promise<Uint8Array | null> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.byteLength;
      // Leaving the loop cancels the download.
      if (size > maxBytes) return null;
      chunks.push(chunk);
    }
    return new Uint8Array(Buffer.concat(chunks));
  }

  async function fetchMedia({ mediaId, accessToken, signal: limit }: Parameters<MessagingMedia["fetchPhoto"]>[0], filename: string, maxBytes: number): ReturnType<MessagingMedia["fetchPhoto"]> {
    const found = await call({ method: "GET", path: encodeURIComponent(mediaId), accessToken, signal: limit });
    if (!found.success) return found.error.status === 404 ? photoGone() : err(withoutStatus(found.error));
    const media = mediaOf(found.data);
    if (!media.success) return media;
    const address = new URL(media.data.url);
    if (!mayReceiveAccess(address)) return err(invalidAnswer());
    try {
      const response = await fetch(address, { headers: bearer(accessToken), redirect: "error", signal: limit });
      if (!response.ok) {
        await response.body?.cancel();
        return response.status === 404 ? photoGone() : err(failureOf(response.status, null));
      }
      const bytes = await limitedBytes(response, maxBytes);
      return bytes === null ? tooLarge() : ok({ bytes, filename, declaredContentType: media.data.mimeType });
    } catch {
      return unavailable();
    }
  }

  return {
    async postMessage({ externalNumberId, accessToken, recipient, message, reference, signal }) {
      const answer = await call({ method: "POST", path: `${encodeURIComponent(externalNumberId)}/messages`, accessToken,
        body: bodyOf(recipient, message, reference), signal: AbortSignal.any([signal, AbortSignal.timeout(config.timeoutMs)]) });
      return postedMessageOf(answer.success ? { status: 200, body: answer.data } : { status: answer.error.status, body: answer.error.answer });
    },
    async readAccountTimeZone({ externalAccountId, accessToken, signal }) {
      const deadline = AbortSignal.timeout(config.timeoutMs);
      const answer = await call({ method: "GET", path: encodeURIComponent(externalAccountId), query: { fields: "timezone_id" }, accessToken,
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
      if (!answer.success) return err(withoutStatus(answer.error));
      const zone = timeZoneOf(answer.data);
      // The country's zone is kept in its place, so the unknown one is only visible here. A failed answer has no body to read.
      if (zone.success && zone.data === null) {
        const id = (answer.data as Readonly<{ timezone_id?: unknown }>).timezone_id;
        if (id !== undefined) log.warn({ event: "messaging_time_zone_unknown", externalAccountId, timeZoneId: String(id) }, "messaging_time_zone_unknown");
      }
      return zone;
    },
    requestContacts: ({ externalNumberId, accessToken }) => requestSync(externalNumberId, accessToken, "smb_app_state_sync"),
    requestHistory: ({ externalNumberId, accessToken }) => requestSync(externalNumberId, accessToken, "history"),
    fetchPhoto: (query) => fetchMedia({ ...query, signal: AbortSignal.any([query.signal, AbortSignal.timeout(config.timeoutMs)]) }, "photo", imageUploadLimits.maxBytes),
    // An audio may take longer than one call to the API: only the caller's time limits it.
    fetchAudio: (query) => fetchMedia(query, "audio", maxAudioBytes),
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
