import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderLinkMessage } from "@mobile/features/whatsapp/domain/order-link";
import type { LinkMessageRecord, MessageStore, OrderLinkGateway, Session } from "@mobile/features/whatsapp/application/ports";
import type { LinkId, NativeMessageId, WhatsAppAccountId, WhatsAppChatId } from "@mobile/features/whatsapp/domain/ids";
import { sendError, type SendError, type SendState } from "@mobile/features/whatsapp/domain/outgoing-message";
import type { StoredMessage } from "@mobile/features/whatsapp/domain/stored-message";

export type ReadyOrderLink = Extract<OrderLinkMessage, { kind: "ready" }>;

/** The text and link that replace those of a message being retried. */
export type LinkContent = Readonly<{ text: string; url: string }>;

/** The order's link as core has it now, when it can be sent. `reviewed` is true only right after confirming a review. */
export async function readOrderLink(
  orderLinks: Pick<OrderLinkGateway, "loadLinkMessage">, orderId: string, reviewed: boolean,
): Promise<Result<ReadyOrderLink, SendError>> {
  const read = await orderLinks.loadLinkMessage(orderId);
  if (!read.success) return err(sendError("LINK_UNREADABLE"));
  const link = read.data;
  const order = { id: orderId, number: link.number };
  if (link.kind === "cancelled") return err(sendError("ORDER_CANCELLED", order));
  if (link.kind === "store_link_required") return err(sendError("STORE_LINK_REQUIRED", order));
  return link.reviewDue && !reviewed ? err(sendError("REVIEW_DUE", order)) : ok(link);
}

/**
 * What a retry sends. One that certainly did not leave takes the current text and link; one in doubt keeps what the
 * buyer may already have (null), and is not sent at all once its link stopped opening the order.
 */
export function retryContent(send: SendState, storedUrl: string, orderId: string, current: ReadyOrderLink): Result<LinkContent | null, SendError> {
  if (send.kind !== "failed" || send.failure !== "in_doubt") return ok({ text: current.text, url: current.url });
  return storedUrl === current.url ? ok(null) : err(sendError("LINK_NO_LONGER_WORKS", { id: orderId, number: current.number }));
}

type Sent = Result<Readonly<{ messageId: NativeMessageId }>, SendError>;

export type SendOrderLinkDeps = Readonly<{
  store: Pick<MessageStore, "findChat" | "listUnsentLinks">;
  orderLinks: Pick<OrderLinkGateway, "loadLinkMessage">;
  /** The company rule of every send. */
  sender: () => Promise<Result<Session, SendError>>;
  /** One link operation per order at a time. */
  exclusively: <T>(orderId: string, operation: () => Promise<Result<T, SendError>>) => Promise<Result<T, SendError>>;
  insert: (
    session: Session, chat: Readonly<{ chatId: WhatsAppChatId; accountId: WhatsAppAccountId; linkId: LinkId }>, text: string, link: LinkMessageRecord,
  ) => Promise<Sent>;
  retry: (companyId: Session["companyId"], message: StoredMessage, replacement: LinkContent | null) => Promise<Result<void, SendError>>;
}>;

export function createSendOrderLink(deps: SendOrderLinkDeps) {
  return async function sendOrderLink(input: Readonly<{ chatId: WhatsAppChatId; orderId: string; reviewed: boolean }>): Promise<Sent> {
    const session = await deps.sender();
    if (!session.success) return session;
    const { companyId } = session.data;
    return deps.exclusively(input.orderId, async (): Promise<Sent> => {
      const link = await readOrderLink(deps.orderLinks, input.orderId, input.reviewed);
      if (!link.success) return link;
      const chat = await deps.store.findChat(companyId, input.chatId);
      if (!chat.success) return err(sendError("LOCAL_STORAGE_FAILED"));
      if (!chat.data) return err(sendError("CHAT_NOT_FOUND"));
      const unsent = await deps.store.listUnsentLinks(companyId, input.chatId, chat.data.accountId, input.orderId);
      if (!unsent.success) return err(sendError("LOCAL_STORAGE_FAILED"));
      if (unsent.data.some(({ message }) => message.send.kind === "sending")) return err(sendError("ALREADY_SENDING"));
      // Newest first: the latest one that can still be sent is retried instead of creating another.
      for (const { message, url } of unsent.data) {
        const content = retryContent(message.send, url, input.orderId, link.data);
        if (!content.success) continue;
        const retried = await deps.retry(companyId, message, content.data);
        return retried.success ? ok({ messageId: message.id }) : retried;
      }
      return deps.insert(session.data, { chatId: input.chatId, ...chat.data }, link.data.text,
        { orderId: input.orderId, orderNumber: link.data.number, url: link.data.url });
    });
  };
}
