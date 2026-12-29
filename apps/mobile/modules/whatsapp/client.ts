import { requireOptionalNativeModule } from "expo";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { InboxEntry, ReceivedMessage, SendOutcome, WhatsAppClient, WhatsAppError, WhatsAppErrorCode, WhatsAppEvents, WhatsAppOptions } from "@mobile/modules/whatsapp/types";

const codes = ["MODULE_UNAVAILABLE", "NOT_INITIALIZED", "INVALID_INPUT", "INVALID_NATIVE_RESPONSE", "NATIVE_CALL_FAILED", "CONNECTION_FAILED", "SESSION_EXPIRED", "SESSION_STORAGE_FAILED", "SESSION_STORAGE_LIMIT_REACHED", "SESSION_STATE_INVALID", "IDENTITY_UNAVAILABLE", "ACCOUNT_NOT_CONNECTED", "RECOVERY_BUFFER_FULL", "HISTORY_LIMIT_REACHED", "STORAGE_LIMIT_REACHED", "IMAGE_UNAVAILABLE", "IMAGE_DOWNLOAD_FAILED", "IMAGE_DELETE_FAILED", "REMOTE_LOGOUT_UNCONFIRMED"] as const;
const codeSchema = z.enum(codes);
const states = z.enum(["disconnected", "connecting", "awaitingQr", "connected", "reconnecting", "sessionExpired"]);
const messageId = z.string().regex(/^wa-message:v1:[A-Za-z0-9_-]+$/);
const imageReference = z.object({ messageId, downloadReference: z.string().max(16384).regex(/^wa-image:v1:[A-Za-z0-9_-]+$/) }).strict();
// Unix milliseconds, or absent/null when WhatsApp's own time was missing or invalid (decision 2026-10-10, IT-MSG-07).
// Native omits the key; null is accepted and normalized away so the consumer sees only "number or absent". A present
// value is a real date (> 0): 0 is never an "unknown" marker and would read as 1970.
const unknownDate = z.number().int().positive().safe().nullish().transform((value) => value ?? undefined);
const message = z.object({
  id: messageId, accountId: z.string().regex(/^[0-9]+@lid$/), whatsappMessageId: z.string().min(1), chatId: z.string().regex(/^[0-9]+@lid$/),
  direction: z.enum(["incoming", "outgoing"]), timestamp: unknownDate, text: z.string().optional(),
  image: z.object({ mimeType: z.string().min(1).optional(), size: z.number().int().nonnegative().optional(), reference: imageReference }).strict().optional(),
}).strict();
const lid = z.string().regex(/^[0-9]+@lid$/);
const phone = z.string().regex(/^[0-9]+@s\.whatsapp\.net$/);
// Opaque Go content: TypeScript never reads inside it (design §6).
const draftSchema = z.string().max(64 * 1024).regex(/^wa-draft:v1:[A-Za-z0-9_-]+$/);
const contractVersion = z.literal(2);
const history = z.literal(true).optional();
const messagePayload = z.strictObject({ contractVersion, kind: z.literal("message"), message, history });
const unresolvedPayload = z.strictObject({
  contractVersion, kind: z.literal("unresolvedMessage"), history,
  message: z.strictObject({ accountId: lid, phoneId: phone, whatsappMessageId: z.string().min(1), draft: draftSchema }),
});
const mappingsPayload = z.strictObject({
  contractVersion, kind: z.literal("identityMappings"), accountId: lid,
  mappings: z.array(z.strictObject({ phoneId: phone, lid })).min(1).max(500),
});
// The same rule as the message contract: 1 to 64 bytes, no whitespace, no leading «@».
const profileUsername = z.string().refine((value) => {
  const bytes = new TextEncoder().encode(value).length;
  return bytes >= 1 && bytes <= 64 && !/\s/u.test(value) && !value.startsWith("@");
});
const profilesPayload = z.strictObject({
  contractVersion, kind: z.literal("contactProfiles"), accountId: lid,
  profiles: z.array(z.strictObject({ chatId: lid, username: profileUsername })).min(1).max(500),
});
const deliveryPayload = z.strictObject({
  contractVersion, kind: z.literal("messageDelivery"), accountId: lid, chatId: lid,
  whatsappMessageIds: z.array(z.string().min(1)).min(1).max(500),
});
const inboxPayload = z.discriminatedUnion("kind", [messagePayload, unresolvedPayload, mappingsPayload, profilesPayload, deliveryPayload]);
// The send requests and answers have their own contract version, the same in Go.
const sendContractVersion = 1;
// The library's message id format.
const outgoingMessageId = z.string().regex(/^3EB0[0-9A-F]{18}$/);
const outgoingIdentity = z.strictObject({ contractVersion: z.literal(sendContractVersion), id: messageId, whatsappMessageId: outgoingMessageId });
const outcomeResponse = z.discriminatedUnion("outcome", [
  z.strictObject({ contractVersion: z.literal(sendContractVersion), outcome: z.literal("accepted"), timestamp: z.number().int().positive().safe().optional() }),
  z.strictObject({ contractVersion: z.literal(sendContractVersion), outcome: z.literal("not_sent") }),
  z.strictObject({ contractVersion: z.literal(sendContractVersion), outcome: z.literal("refused"), code: z.number().int() }),
  z.strictObject({ contractVersion: z.literal(sendContractVersion), outcome: z.literal("unconfirmed") }),
]);
const newOutgoingInput = z.strictObject({ accountId: lid, chatId: lid });
const sendInput = z.strictObject({
  accountId: lid, chatId: lid, whatsappMessageId: outgoingMessageId,
  text: z.string().min(1).refine((value) => new TextEncoder().encode(value).length <= 65536),
  timeoutMs: z.number().int().min(1000).max(60000),
});
/** Failures that happen before anything can reach WhatsApp; any other failed call may have sent. */
const certainlyNotSent: readonly WhatsAppErrorCode[] = ["MODULE_UNAVAILABLE", "NOT_INITIALIZED", "INVALID_INPUT"];

function parseJson(data: unknown): unknown {
  if (typeof data !== "string") return undefined;
  try { return JSON.parse(data); } catch { return undefined; }
}
function parseOutcome(data: unknown): SendOutcome | null {
  const parsed = outcomeResponse.safeParse(parseJson(data));
  if (!parsed.success) return null;
  const answer = parsed.data;
  if (answer.outcome === "accepted") return { kind: "accepted", timestamp: answer.timestamp ?? null };
  if (answer.outcome === "refused") return { kind: "refused", code: answer.code };
  return { kind: answer.outcome };
}
const completedResponse = z.strictObject({ contractVersion, messages: z.array(message.nullable()) });
const inboxResponse = z.strictObject({ entries: z.array(z.strictObject({ sequence: z.number().int().positive().safe(), payload: z.string() })) });
const INBOX_LIMIT = 100;

/** Maps one native inbox row to its entry. A payload that fails the contract is `unreadable`, never an exception. */
export function parseInboxEntry(sequence: number, payload: string): InboxEntry {
  let json: unknown;
  try { json = JSON.parse(payload); } catch { return { sequence, kind: "unreadable" }; }
  const parsed = inboxPayload.safeParse(json);
  if (!parsed.success) return { sequence, kind: "unreadable" };
  const { contractVersion: _version, ...entry } = parsed.data;
  return { sequence, ...entry } as InboxEntry;
}

/** Go's answer to `completeMessages`: one message or null per requested item, in order; null when the answer is not valid. */
export function parseCompletedMessages(json: string, count: number): (ReceivedMessage | null)[] | null {
  let value: unknown;
  try { value = JSON.parse(json); } catch { return null; }
  const parsed = completedResponse.safeParse(value);
  return parsed.success && parsed.data.messages.length === count ? (parsed.data.messages as (ReceivedMessage | null)[]) : null;
}

const eventSchemas = {
  qr: z.object({ value: z.string().min(1), expiresAt: z.number().int().positive() }).strict(),
  connectionChanged: z.object({ state: states, accountId: z.string().regex(/^[0-9]+@lid$/).optional() }).strict(),
  // Native may announce with an empty map or with no body at all; both mean "no payload".
  inboxChanged: z.object({}).strict().nullish().transform((): Record<string, never> => ({})),
  error: z.object({ code: codeSchema, message: z.string() }).strict(),
};
const optionsSchema = z.object({ maxImageStorageBytes: z.number().int().positive().safe().optional(), maxRecoveryBufferBytes: z.number().int().positive().safe().optional() }).strict();
// A downloaded image is a private file URI plus its verified MIME and size; never bytes or base64.
const imageSchema = z.object({ uri: z.string().startsWith("file://").max(4096), mimeType: z.string().regex(/^image\/[A-Za-z0-9.+-]+$/), size: z.number().int().positive().safe() }).strict();
const success = z.object({ success: z.literal(true), data: z.unknown().optional() }).strict();
const failure = z.object({ success: z.literal(false), error: z.object({ code: codeSchema, message: z.string().optional() }).strict() }).strict();
const nativeResult = z.union([success, failure]);
type NativeWhatsApp = {
  initialize(options: WhatsAppOptions): Promise<unknown>;
  connect(): Promise<unknown>;
  disconnect(): Promise<unknown>;
  logout(): Promise<unknown>;
  /** Absent in the iOS module. */
  deleteLocalData?(): Promise<unknown>;
  readInbox(limit: number): Promise<unknown>;
  deleteInboxEntries(sequences: number[]): Promise<unknown>;
  completeMessages(request: string): Promise<unknown>;
  downloadImage(reference: z.infer<typeof imageReference>): Promise<unknown>;
  deleteDownloadedImage(id: string): Promise<unknown>;
  /** Absent in the iOS module. */
  newOutgoingMessage?(request: string): Promise<unknown>;
  sendText?(request: string): Promise<unknown>;
  addListener(event: keyof WhatsAppEvents, listener: (payload: unknown) => void): { remove(): void };
};
type ListenerEntry<E extends keyof WhatsAppEvents> = { listener: (payload: WhatsAppEvents[E]) => void };

const diagnostics: Record<WhatsAppErrorCode, string> = {
  MODULE_UNAVAILABLE: "WhatsApp native module is unavailable", NOT_INITIALIZED: "WhatsApp is not initialized",
  INVALID_INPUT: "Invalid WhatsApp input", INVALID_NATIVE_RESPONSE: "Invalid WhatsApp native response",
  NATIVE_CALL_FAILED: "WhatsApp native call failed", CONNECTION_FAILED: "WhatsApp connection failed",
  SESSION_EXPIRED: "WhatsApp session expired", SESSION_STORAGE_FAILED: "WhatsApp session storage failed",
  SESSION_STORAGE_LIMIT_REACHED: "WhatsApp session storage limit reached", SESSION_STATE_INVALID: "WhatsApp session state is invalid",
  IDENTITY_UNAVAILABLE: "WhatsApp identity is unavailable", ACCOUNT_NOT_CONNECTED: "WhatsApp account is not connected",
  RECOVERY_BUFFER_FULL: "WhatsApp recovery buffer is full", HISTORY_LIMIT_REACHED: "WhatsApp history limit reached",
  STORAGE_LIMIT_REACHED: "WhatsApp storage limit reached", IMAGE_UNAVAILABLE: "WhatsApp image is unavailable",
  IMAGE_DOWNLOAD_FAILED: "WhatsApp image download failed", IMAGE_DELETE_FAILED: "WhatsApp image deletion failed",
  REMOTE_LOGOUT_UNCONFIRMED: "WhatsApp remote logout was not confirmed",
};
const failureResult = (code: WhatsAppErrorCode): Result<never, WhatsAppError> => err({ code, message: diagnostics[code] });

export function createWhatsAppClient(resolveNative: () => NativeWhatsApp | null = () => requireOptionalNativeModule<NativeWhatsApp>("WhatsApp"), now: () => number = Date.now): WhatsAppClient {
  let native: NativeWhatsApp | null = null;
  let prepared = false;
  let localReady = false;
  let initializing: Promise<Result<void, WhatsAppError>> | null = null;
  let activeOptions = "";
  let initializingOptions = "";
  let sessionInvalid = false;
  let state: WhatsAppEvents["connectionChanged"] | null = null;
  let qr: WhatsAppEvents["qr"] | null = null;
  const listeners = {
    qr: new Set<ListenerEntry<"qr">>(),
    connectionChanged: new Set<ListenerEntry<"connectionChanged">>(),
    inboxChanged: new Set<ListenerEntry<"inboxChanged">>(),
    error: new Set<ListenerEntry<"error">>(),
  };

  function emit<E extends keyof WhatsAppEvents>(event: E, payload: WhatsAppEvents[E]) {
    for (const entry of listeners[event] as Set<ListenerEntry<E>>) {
      try { entry.listener(payload); } catch { /* A consumer callback cannot break the native event stream. */ }
    }
  }
  function receive<E extends keyof WhatsAppEvents>(event: E, payload: unknown) {
    const parsed = eventSchemas[event].safeParse(payload);
    if (!parsed.success) { emit("error", { code: "INVALID_NATIVE_RESPONSE", message: diagnostics.INVALID_NATIVE_RESPONSE }); return; }
    const value = parsed.data as WhatsAppEvents[E];
    if (event === "connectionChanged") {
      state = value as WhatsAppEvents["connectionChanged"];
      if (state.state !== "awaitingQr") qr = null;
    }
    if (event === "qr") {
      const next = value as WhatsAppEvents["qr"];
      if (state?.state !== "awaitingQr" || next.expiresAt <= now()) return;
      qr = next;
    }
    if (event === "error") {
      const error = value as WhatsAppError;
      emit("error", { code: error.code, message: diagnostics[error.code] });
    } else emit(event, value);
  }
  function module(): NativeWhatsApp | null {
    if (native) return native;
    try { native = resolveNative(); } catch { return null; }
    if (!native) return null;
    const subscriptions: Array<{ remove(): void }> = [];
    for (const event of ["connectionChanged", "qr", "inboxChanged", "error"] as const) {
      try { subscriptions.push(native.addListener(event, (payload) => receive(event, payload))); }
      catch { for (const subscription of subscriptions) subscription.remove(); native = null; return null; }
    }
    return native;
  }
  async function call<T>(method: keyof Pick<NativeWhatsApp, "initialize" | "connect" | "disconnect" | "logout" | "deleteLocalData" | "readInbox" | "deleteInboxEntries" | "completeMessages" | "downloadImage" | "deleteDownloadedImage" | "newOutgoingMessage" | "sendText">, args: unknown[], parse: (data: unknown) => T | null): Promise<Result<T, WhatsAppError>> {
    const target = module();
    if (!target) return failureResult("MODULE_UNAVAILABLE");
    if (typeof target[method] !== "function") return failureResult(method === "sendText" || method === "newOutgoingMessage" || method === "deleteLocalData" ? "MODULE_UNAVAILABLE" : "NATIVE_CALL_FAILED");
    try {
      const raw = await (target[method] as (...args: unknown[]) => Promise<unknown>)(...args);
      const result = nativeResult.safeParse(raw);
      if (!result.success) return failureResult("INVALID_NATIVE_RESPONSE");
      if (!result.data.success) return failureResult(result.data.error.code);
      const data = parse(result.data.data);
      return data === null ? failureResult("INVALID_NATIVE_RESPONSE") : ok(data);
    } catch { return failureResult("NATIVE_CALL_FAILED"); }
  }
  /** The module must exist and local storage be prepared before any inbox operation. */
  function localUnavailable(): Result<never, WhatsAppError> | null {
    if (!module()) return failureResult("MODULE_UNAVAILABLE");
    return localReady ? null : failureResult("NOT_INITIALIZED");
  }
  const empty = (data: unknown) => data === undefined || data === null ? undefined : null;
  async function initialize(options: WhatsAppOptions = {}): Promise<Result<void, WhatsAppError>> {
    if (!optionsSchema.safeParse(options).success) return failureResult("INVALID_INPUT");
    const effective = JSON.stringify({ maxImageStorageBytes: options.maxImageStorageBytes ?? 50 * 1024 * 1024, maxRecoveryBufferBytes: options.maxRecoveryBufferBytes ?? 10 * 1024 * 1024 });
    if (initializing) return effective === initializingOptions ? initializing : failureResult("INVALID_INPUT");
    if (prepared && effective === activeOptions) return ok(undefined);
    initializingOptions = effective;
    const wasPrepared = prepared;
    initializing = (async () => {
      const result = await call("initialize", [options], (data) => {
        const parsed = eventSchemas.connectionChanged.extend({ qr: eventSchemas.qr.optional() }).safeParse(data);
        return parsed.success ? parsed.data : null;
      });
      if (result.success) {
        prepared = localReady = true;
        sessionInvalid = false;
        activeOptions = effective;
        const { qr: currentQr, ...connection } = result.data;
        receive("connectionChanged", connection);
        if (currentQr) receive("qr", currentQr);
        return ok(undefined);
      }
      // INVALID_INPUT from a prepared module is native refusing different options while reception is
      // requested (or the values themselves): it decides before it stops or publishes anything, so the
      // running module is untouched and stays usable. Any other failure may have published the options
      // without an answer, so the next initialize must reach native and reread the published state.
      if (wasPrepared && result.error.code === "INVALID_INPUT") return result;
      prepared = false;
      activeOptions = "";
      if (result.error.code === "SESSION_STATE_INVALID") {
        localReady = true; prepared = false; sessionInvalid = true;
        receive("connectionChanged", { state: "disconnected" });
        // The inbox stays readable and deletable while the session itself is invalid.
      }
      return result;
    })();
    const result = await initializing;
    initializing = null;
    initializingOptions = "";
    return result;
  }
  /** Simultaneous logouts share one native call and its result; later admissions wait for it. */
  let loggingOut: Promise<Result<void, WhatsAppError>> | null = null;
  async function operation(method: "connect" | "disconnect" | "logout"): Promise<Result<void, WhatsAppError>> {
    if (!module()) return failureResult("MODULE_UNAVAILABLE");
    if (method === "logout" && loggingOut) return loggingOut;
    if (loggingOut) await loggingOut;
    if (method === "connect" && sessionInvalid) return failureResult("SESSION_STATE_INVALID");
    if (!prepared && !(method !== "connect" && localReady)) return failureResult("NOT_INITIALIZED");
    if (method !== "logout") return call(method, [], empty);
    loggingOut = logout();
    try { return await loggingOut; } finally { loggingOut = null; }
  }
  /** Unconfirmed remote unlink still retired the local session; any other failure kept it. */
  async function logout(): Promise<Result<void, WhatsAppError>> {
    const result = await call("logout", [], empty);
    if (result.success || result.error.code === "REMOTE_LOGOUT_UNCONFIRMED") {
      prepared = localReady = true;
      sessionInvalid = false;
      receive("connectionChanged", { state: "disconnected" });
    }
    return result;
  }
  async function deleteLocalData(): Promise<Result<void, WhatsAppError>> {
    if (!module()) return failureResult("MODULE_UNAVAILABLE");
    if (initializing) await initializing;
    const result = await call("deleteLocalData", [], empty);
    if (!result.success && result.error.code === "MODULE_UNAVAILABLE") return result;
    // Native may have deleted part of its state even when it failed, so the next initialize must reach it.
    prepared = localReady = sessionInvalid = false;
    activeOptions = "";
    receive("connectionChanged", { state: "disconnected" });
    return result;
  }
  return {
    initialize,
    deleteLocalData,
    connect: () => operation("connect"), disconnect: () => operation("disconnect"), logout: () => operation("logout"),
    readInbox: async (limit) => {
      if (!Number.isInteger(limit) || limit < 1 || limit > INBOX_LIMIT) return failureResult("INVALID_INPUT");
      const unavailable = localUnavailable();
      if (unavailable) return unavailable;
      return call("readInbox", [limit], (data) => {
        const parsed = inboxResponse.safeParse(data);
        if (!parsed.success || parsed.data.entries.length > limit) return null;
        return parsed.data.entries.map((entry) => parseInboxEntry(entry.sequence, entry.payload));
      });
    },
    deleteInboxEntries: async (sequences) => {
      const valid = Array.isArray(sequences) && sequences.length >= 1 && sequences.length <= INBOX_LIMIT
        && sequences.every((sequence) => Number.isSafeInteger(sequence) && sequence > 0);
      if (!valid) return failureResult("INVALID_INPUT");
      const unavailable = localUnavailable();
      if (unavailable) return unavailable;
      return call("deleteInboxEntries", [[...sequences]], empty);
    },
    completeMessages: async (items) => {
      const valid = Array.isArray(items) && items.length >= 1 && items.length <= INBOX_LIMIT
        && items.every((item) => draftSchema.safeParse(item?.draft).success && lid.safeParse(item?.chatId).success);
      if (!valid) return failureResult("INVALID_INPUT");
      const unavailable = localUnavailable();
      if (unavailable) return unavailable;
      const request = JSON.stringify({ contractVersion: 2, items: items.map(({ draft, chatId }) => ({ draft, chatId })) });
      return call("completeMessages", [request], (data) => typeof data === "string" ? parseCompletedMessages(data, items.length) : null);
    },
    downloadImage: (reference) => {
      if (!imageReference.safeParse(reference).success) return Promise.resolve(failureResult("INVALID_INPUT"));
      if (!module()) return Promise.resolve(failureResult("MODULE_UNAVAILABLE"));
      if (!localReady) return Promise.resolve(failureResult("NOT_INITIALIZED"));
      return call("downloadImage", [reference], (data) => imageSchema.safeParse(data).data ?? null);
    },
    deleteDownloadedImage: (id) => {
      if (!messageId.safeParse(id).success) return Promise.resolve(failureResult("INVALID_INPUT"));
      if (!module()) return Promise.resolve(failureResult("MODULE_UNAVAILABLE"));
      if (!localReady) return Promise.resolve(failureResult("NOT_INITIALIZED"));
      return call("deleteDownloadedImage", [id], empty);
    },
    supportsSending: () => typeof module()?.sendText === "function",
    newOutgoingMessage: async (input) => {
      if (!newOutgoingInput.safeParse(input).success) return failureResult("INVALID_INPUT");
      const request = JSON.stringify({ contractVersion: sendContractVersion, accountId: input.accountId, chatId: input.chatId });
      return call("newOutgoingMessage", [request], (data) => {
        const parsed = outgoingIdentity.safeParse(parseJson(data));
        return parsed.success ? { id: parsed.data.id, whatsappMessageId: parsed.data.whatsappMessageId } : null;
      });
    },
    sendText: async (input) => {
      const attempt = async (): Promise<Result<SendOutcome, WhatsAppError>> => {
        if (!sendInput.safeParse(input).success) return failureResult("INVALID_INPUT");
        if (!module()) return failureResult("MODULE_UNAVAILABLE");
        if (!prepared) return failureResult("NOT_INITIALIZED");
        const { accountId, chatId, whatsappMessageId, text, timeoutMs } = input;
        return call("sendText", [JSON.stringify({ contractVersion: sendContractVersion, accountId, chatId, whatsappMessageId, text, timeoutMs })], parseOutcome);
      };
      const result = await attempt();
      if (result.success) return result;
      return ok({ kind: certainlyNotSent.includes(result.error.code) ? "not_sent" : "unconfirmed" });
    },
    addListener<E extends keyof WhatsAppEvents>(event: E, listener: (payload: WhatsAppEvents[E]) => void) {
      const set = listeners[event] as unknown as Set<ListenerEntry<E>>;
      const entry = { listener };
      set.add(entry);
      module();
      const current = event === "connectionChanged" ? state : event === "qr" ? qr : null;
      if (current) queueMicrotask(() => {
        if (!set.has(entry)) return;
        if (event === "connectionChanged" && current !== state) return;
        if (event === "qr" && (current !== qr || state?.state !== "awaitingQr" || qr.expiresAt <= now())) return;
        try { listener(current as WhatsAppEvents[E]); } catch { /* Listener failure cannot affect another subscription. */ }
      });
      return { remove: () => { set.delete(entry); } };
    },
  };
}

export const WhatsApp = createWhatsAppClient();
