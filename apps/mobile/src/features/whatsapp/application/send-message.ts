import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { SendOutcome } from "@mobile/modules/whatsapp/types";
import type { Clock, LinkStore, MessageStore, Session, WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import { parseNativeMessageId, parseProtocolMessageId, type NativeMessageId, type ProtocolMessageId, type WhatsAppAccountId, type WhatsAppChatId } from "@mobile/features/whatsapp/domain/ids";
import { MAX_TEXT_LENGTH, SEND_TIMEOUT_MS } from "@mobile/features/whatsapp/domain/outgoing-message";

export type SendErrorCode = "EMPTY_TEXT" | "TEXT_TOO_LONG" | "CHAT_NOT_FOUND" | "LOCAL_STORAGE_FAILED" | "SENDING_UNAVAILABLE" | "ALREADY_SENDING";
export type SendError = Readonly<{ code: SendErrorCode; message: string }>;

export type SendMessageDeps = Readonly<{
  store: Pick<MessageStore, "findChat" | "findMessage" | "insertOutgoing" | "startRetry" | "finishAttempt" | "recoverInterrupted">;
  links: Pick<LinkStore, "active">;
  whatsapp: Pick<WhatsAppGateway, "supportsSending" | "newOutgoingMessage" | "sendText">;
  session: () => Session | null;
  now: Clock;
  wakeSync: () => void;
  debug?: (event: string, detail?: Readonly<Record<string, string | number | boolean | null>>) => void;
}>;

type Attempt = Readonly<{
  id: NativeMessageId; whatsappMessageId: ProtocolMessageId; accountId: WhatsAppAccountId; chatId: WhatsAppChatId; text: string; retry: boolean;
}>;

const diagnostics: Record<SendErrorCode, string> = {
  EMPTY_TEXT: "The text is empty", TEXT_TOO_LONG: "The text is too long", CHAT_NOT_FOUND: "The chat or message is not on this phone",
  LOCAL_STORAGE_FAILED: "Local storage failed", SENDING_UNAVAILABLE: "This phone cannot send for this company", ALREADY_SENDING: "The message is not waiting for a retry",
};
const fail = (code: SendErrorCode): Result<never, SendError> => err({ code, message: diagnostics[code] });

/**
 * Sends texts: each use case answers once the row is stored and the attempt goes on in one queue, so messages leave in order.
 * `inFlight` names the messages this process is sending; recovery leaves them alone.
 */
export function createMessageSender(deps: SendMessageDeps) {
  const inFlight = new Set<NativeMessageId>();
  let queue: Promise<void> = Promise.resolve();

  /**
   * The company rule of every send: the native module compares the number, not the company, so this is what keeps a
   * company from sending through a phone another one linked.
   */
  async function sender(): Promise<Result<Session, SendError>> {
    const session = deps.session();
    if (!session || !deps.whatsapp.supportsSending()) return fail("SENDING_UNAVAILABLE");
    const active = await deps.links.active();
    if (!active.success) return fail("LOCAL_STORAGE_FAILED");
    return active.data?.companyId === session.companyId ? ok(session) : fail("SENDING_UNAVAILABLE");
  }

  async function runAttempt(attempt: Attempt): Promise<void> {
    const startedAt = deps.now().getTime();
    let outcome: SendOutcome;
    try {
      const sent = await deps.whatsapp.sendText({
        accountId: attempt.accountId, chatId: attempt.chatId, whatsappMessageId: attempt.whatsappMessageId, text: attempt.text, timeoutMs: SEND_TIMEOUT_MS,
      });
      outcome = sent.success ? sent.data : { kind: "unconfirmed" };
    } catch {
      outcome = { kind: "unconfirmed" };
    }
    let finished = await deps.store.finishAttempt(attempt.id, outcome);
    // Written once more; if that fails too, the row leaves the in-flight set and recovery settles it.
    if (!finished.success) finished = await deps.store.finishAttempt(attempt.id, outcome);
    if (!finished.success || finished.data === null) return;
    const state = finished.data;
    deps.debug?.("message_send_finished", {
      outcome: outcome.kind, failure: state.kind === "failed" ? state.failure : null, refusalCode: outcome.kind === "refused" ? outcome.code : null,
      durationMs: deps.now().getTime() - startedAt, retry: attempt.retry, link: false,
    });
    if (state.kind === "sent") deps.wakeSync();
  }

  function enqueue(attempt: Attempt): void {
    queue = queue.then(() => runAttempt(attempt)).catch(() => undefined).finally(() => { inFlight.delete(attempt.id); });
  }

  async function sendText(input: Readonly<{ chatId: WhatsAppChatId; text: string }>): Promise<Result<Readonly<{ messageId: NativeMessageId }>, SendError>> {
    const text = input.text.trim();
    if (text === "") return fail("EMPTY_TEXT");
    if (text.length > MAX_TEXT_LENGTH) return fail("TEXT_TOO_LONG");
    const session = await sender();
    if (!session.success) return session;
    const { companyId, userId } = session.data;
    const chat = await deps.store.findChat(companyId, input.chatId);
    if (!chat.success) return fail("LOCAL_STORAGE_FAILED");
    if (!chat.data) return fail("CHAT_NOT_FOUND");
    const identity = await deps.whatsapp.newOutgoingMessage({ accountId: chat.data.accountId, chatId: input.chatId });
    if (!identity.success) return fail("SENDING_UNAVAILABLE");
    const id = parseNativeMessageId(identity.data.id);
    const whatsappMessageId = parseProtocolMessageId(identity.data.whatsappMessageId);
    if (!id.success || !whatsappMessageId.success) return fail("SENDING_UNAVAILABLE");

    const message = { id: id.data, whatsappMessageId: whatsappMessageId.data, accountId: chat.data.accountId, chatId: input.chatId, text };
    // Before the row exists: a recovery running meanwhile must not take it for one left by a closed app.
    inFlight.add(message.id);
    const stored = await deps.store.insertOutgoing({ ...message, companyId, userId, linkId: chat.data.linkId }, deps.now());
    if (!stored.success) {
      inFlight.delete(message.id);
      return fail("LOCAL_STORAGE_FAILED");
    }
    enqueue({ ...message, retry: false });
    return ok({ messageId: message.id });
  }

  async function retryMessage(input: Readonly<{ messageId: NativeMessageId }>): Promise<Result<void, SendError>> {
    const session = await sender();
    if (!session.success) return session;
    const { companyId } = session.data;
    const found = await deps.store.findMessage(companyId, input.messageId);
    if (!found.success) return fail("LOCAL_STORAGE_FAILED");
    const message = found.data;
    if (!message || message.content.type !== "text") return fail("CHAT_NOT_FOUND");
    // A retry is the chat's newest row, so one of a previous number would give the chat that number again.
    const chat = await deps.store.findChat(companyId, message.chatId);
    if (!chat.success) return fail("LOCAL_STORAGE_FAILED");
    if (chat.data?.accountId !== message.accountId) return fail("SENDING_UNAVAILABLE");
    // Checked and taken without an await between them: two taps start one attempt.
    if (inFlight.has(message.id)) return fail("ALREADY_SENDING");
    inFlight.add(message.id);
    const started = await deps.store.startRetry(companyId, message.id, deps.now());
    if (!started.success || !started.data) {
      inFlight.delete(message.id);
      return fail(started.success ? "ALREADY_SENDING" : "LOCAL_STORAGE_FAILED");
    }
    enqueue({
      id: message.id, whatsappMessageId: message.whatsappMessageId, accountId: message.accountId, chatId: message.chatId,
      text: message.content.text, retry: true,
    });
    return ok(undefined);
  }

  /** Settles the messages a closed app or a failed write left as being sent. */
  async function recoverInterrupted(): Promise<void> {
    const recovered = await deps.store.recoverInterrupted(() => [...inFlight]);
    if (!recovered.success || recovered.data === 0) return;
    deps.debug?.("message_sends_recovered", { count: recovered.data });
    // Some of them may be sent, by their delivery signal.
    deps.wakeSync();
  }

  return { sendText, retryMessage, recoverInterrupted } as const;
}
