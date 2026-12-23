import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { SendOutcome } from "@mobile/modules/whatsapp/types";
import type { Clock, LinkMessageRecord, LinkStore, MessageStore, OrderLinkGateway, Session, WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import { createSendOrderLink, readOrderLink, retryContent, type LinkContent } from "@mobile/features/whatsapp/application/send-order-link";
import { parseNativeMessageId, parseProtocolMessageId, type LinkId, type NativeMessageId, type ProtocolMessageId, type WhatsAppAccountId, type WhatsAppChatId } from "@mobile/features/whatsapp/domain/ids";
import { MAX_TEXT_LENGTH, SEND_TIMEOUT_MS, sendError, type SendError, type SendErrorCode } from "@mobile/features/whatsapp/domain/outgoing-message";
import type { StoredMessage } from "@mobile/features/whatsapp/domain/stored-message";

export type { SendError, SendErrorCode };

export type SendMessageDeps = Readonly<{
  store: Pick<MessageStore, "findChat" | "findMessage" | "findLinkMessage" | "listUnsentLinks" | "insertOutgoing" | "startRetry" | "finishAttempt" | "recoverInterrupted">;
  orderLinks: Pick<OrderLinkGateway, "loadLinkMessage">;
  links: Pick<LinkStore, "active">;
  whatsapp: Pick<WhatsAppGateway, "supportsSending" | "newOutgoingMessage" | "sendText">;
  session: () => Session | null;
  now: Clock;
  wakeSync: () => void;
  debug?: (event: string, detail?: Readonly<Record<string, string | number | boolean | null>>) => void;
}>;

type Attempt = Readonly<{
  id: NativeMessageId; whatsappMessageId: ProtocolMessageId; accountId: WhatsAppAccountId; chatId: WhatsAppChatId; text: string; retry: boolean; link: boolean;
}>;

const fail = (code: SendErrorCode): Result<never, SendError> => err(sendError(code));

/**
 * Sends texts: each use case answers once the row is stored and the attempt goes on in one queue, so messages leave in order.
 * `inFlight` names the messages this process is sending; recovery leaves them alone.
 */
export function createMessageSender(deps: SendMessageDeps) {
  const inFlight = new Set<NativeMessageId>();
  const linkOrders = new Set<string>();
  let queue: Promise<void> = Promise.resolve();

  /** Runs one link operation per order at a time: a second tap meanwhile is told the message is already being sent. */
  async function exclusively<T>(orderId: string, operation: () => Promise<Result<T, SendError>>): Promise<Result<T, SendError>> {
    if (linkOrders.has(orderId)) return fail("ALREADY_SENDING");
    linkOrders.add(orderId);
    try {
      return await operation();
    } finally {
      linkOrders.delete(orderId);
    }
  }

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
      durationMs: deps.now().getTime() - startedAt, retry: attempt.retry, link: attempt.link,
    });
    // A link in doubt counts as taken too, and waits to be recorded.
    if (state.kind === "sent" || attempt.link) deps.wakeSync();
  }

  function enqueue(attempt: Attempt): void {
    queue = queue.then(() => runAttempt(attempt)).catch(() => undefined).finally(() => { inFlight.delete(attempt.id); });
  }

  /** Creates the identity, stores the row and queues its attempt; `link` when the message carries an order's link. */
  async function insert(
    session: Session, chat: Readonly<{ chatId: WhatsAppChatId; accountId: WhatsAppAccountId; linkId: LinkId }>, text: string, link: LinkMessageRecord | null,
  ): Promise<Result<Readonly<{ messageId: NativeMessageId }>, SendError>> {
    const identity = await deps.whatsapp.newOutgoingMessage({ accountId: chat.accountId, chatId: chat.chatId });
    if (!identity.success) return fail("SENDING_UNAVAILABLE");
    const id = parseNativeMessageId(identity.data.id);
    const whatsappMessageId = parseProtocolMessageId(identity.data.whatsappMessageId);
    if (!id.success || !whatsappMessageId.success) return fail("SENDING_UNAVAILABLE");

    const message = { id: id.data, whatsappMessageId: whatsappMessageId.data, accountId: chat.accountId, chatId: chat.chatId, text };
    // Before the row exists: a recovery running meanwhile must not take it for one left by a closed app.
    inFlight.add(message.id);
    const stored = await deps.store.insertOutgoing(
      { ...message, companyId: session.companyId, userId: session.userId, linkId: chat.linkId }, deps.now(), link ?? undefined,
    );
    if (!stored.success || !stored.data) {
      inFlight.delete(message.id);
      return fail(stored.success ? "ALREADY_SENDING" : "LOCAL_STORAGE_FAILED");
    }
    enqueue({ ...message, retry: false, link: link !== null });
    return ok({ messageId: message.id });
  }

  async function sendText(input: Readonly<{ chatId: WhatsAppChatId; text: string }>): Promise<Result<Readonly<{ messageId: NativeMessageId }>, SendError>> {
    const text = input.text.trim();
    if (text === "") return fail("EMPTY_TEXT");
    if (text.length > MAX_TEXT_LENGTH) return fail("TEXT_TOO_LONG");
    const session = await sender();
    if (!session.success) return session;
    const chat = await deps.store.findChat(session.data.companyId, input.chatId);
    if (!chat.success) return fail("LOCAL_STORAGE_FAILED");
    if (!chat.data) return fail("CHAT_NOT_FOUND");
    return insert(session.data, { chatId: input.chatId, ...chat.data }, text, null);
  }

  /** Moves a failed message back to being sent and queues it; `replacement` is the current link of one that certainly did not leave. */
  async function retry(companyId: Session["companyId"], message: StoredMessage, replacement: LinkContent | null, link: boolean): Promise<Result<void, SendError>> {
    if (message.content.type !== "text") return fail("CHAT_NOT_FOUND");
    // Checked and taken without an await between them: two taps start one attempt.
    if (inFlight.has(message.id)) return fail("ALREADY_SENDING");
    inFlight.add(message.id);
    const started = await deps.store.startRetry(companyId, message.id, deps.now(), replacement ?? undefined);
    if (!started.success || started.data !== "started") {
      inFlight.delete(message.id);
      if (!started.success) return fail("LOCAL_STORAGE_FAILED");
      return fail(started.data === "other_number" ? "SENDING_UNAVAILABLE" : "ALREADY_SENDING");
    }
    enqueue({
      id: message.id, whatsappMessageId: message.whatsappMessageId, accountId: message.accountId, chatId: message.chatId,
      text: replacement?.text ?? message.content.text, retry: true, link,
    });
    return ok(undefined);
  }

  async function retryMessage(input: Readonly<{ messageId: NativeMessageId; reviewed: boolean }>): Promise<Result<void, SendError>> {
    const session = await sender();
    if (!session.success) return session;
    const { companyId } = session.data;
    const found = await deps.store.findMessage(companyId, input.messageId);
    if (!found.success) return fail("LOCAL_STORAGE_FAILED");
    const message = found.data;
    if (!message || message.content.type !== "text") return fail("CHAT_NOT_FOUND");
    // A retry is the chat's newest row, so one of a previous number would give the chat that number again.
    // `startRetry` checks it again inside its transaction; here it spares reading core.
    const chat = await deps.store.findChat(companyId, message.chatId);
    if (!chat.success) return fail("LOCAL_STORAGE_FAILED");
    if (chat.data?.accountId !== message.accountId) return fail("SENDING_UNAVAILABLE");
    const linked = await deps.store.findLinkMessage(companyId, message.id);
    if (!linked.success) return fail("LOCAL_STORAGE_FAILED");
    const link = linked.data;
    if (!link) return retry(companyId, message, null, false);
    if (message.send.kind !== "failed") return fail("ALREADY_SENDING");
    return exclusively(link.orderId, async () => {
      const current = await readOrderLink(deps.orderLinks, link.orderId, input.reviewed);
      if (!current.success) return current;
      const content = retryContent(message.send, link.url, link.orderId, current.data);
      return content.success ? retry(companyId, message, content.data, true) : content;
    });
  }

  const sendOrderLink = createSendOrderLink({
    store: deps.store, orderLinks: deps.orderLinks, sender, exclusively, insert,
    retry: (companyId, message, replacement) => retry(companyId, message, replacement, true),
  });

  /** Settles the messages a closed app or a failed write left as being sent. */
  async function recoverInterrupted(): Promise<void> {
    const recovered = await deps.store.recoverInterrupted(() => [...inFlight]);
    if (!recovered.success || recovered.data === 0) return;
    deps.debug?.("message_sends_recovered", { count: recovered.data });
    // Some of them may be sent, by their delivery signal.
    deps.wakeSync();
  }

  return { sendText, retryMessage, sendOrderLink, recoverInterrupted } as const;
}
