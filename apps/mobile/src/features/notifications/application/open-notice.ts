import type { Result } from "@shared/result";
import type { NoticeDestination, NoticeSession } from "../domain/notice-destination";

/** Where core says an order notice opens: an order, or «Mensaje de un cliente» when the message is on no phone. */
export type NoticeTarget = Readonly<{ kind: "order"; orderId: string }> | Readonly<{ kind: "customer_message" }>;

/** Where core says a team notice opens. */
export type TeamNoticeTarget =
  | Readonly<{ kind: "order"; orderId: string }>
  | Readonly<{ kind: "customer_message"; messageId: string }>
  | Readonly<{ kind: "automatic_replies" }>;

export type OpenNoticePorts = Readonly<{
  /** The chat of the phone's message that core knows by this id; `null` when the phone no longer has it. */
  findChatOfMessage: (messageId: string) => Promise<Result<string | null, { message: string }>>;
  /** Asks core (`GET /api/seller-notices/:messageId`) where an order notice opens. */
  resolveTarget: (messageId: string) => Promise<Result<NoticeTarget, { message: string }>>;
  /** Asks core where a team notice opens; `null` for a target this app does not know. */
  resolveTeamTarget: (noticeId: string) => Promise<Result<TeamNoticeTarget | null, { message: string }>>;
  /** `true` when there is no unsaved sale or the seller agreed to discard it. */
  confirmDiscard: () => Promise<boolean>;
  go: Readonly<{
    chat: (chatId: string, noticeMessageId: string) => void;
    chatsList: (reason: "chat_missing") => void;
    order: (orderId: string) => void;
    customerMessage: (messageId: string) => void;
    /** «Respuestas automáticas»; whoever may not configure it ends on Home. */
    automaticReplies: () => void;
    home: () => void;
  }>;
}>;

export type OpenOutcome = "opened" | "chat_missing" | "cancelled" | "failed";

/**
 * Opens where a notice points. The destination is resolved before the discard confirmation, so a
 * seller never loses an unsaved sale for a notice that cannot be opened.
 */
export async function openNotice(destination: NoticeDestination, ports: OpenNoticePorts): Promise<OpenOutcome> {
  if (destination.target === "team") {
    const target = await ports.resolveTeamTarget(destination.teamNoticeId);
    if (!target.success) return "failed";
    if (!(await ports.confirmDiscard())) return "cancelled";
    if (target.data === null) ports.go.home();
    else if (target.data.kind === "order") ports.go.order(target.data.orderId);
    else if (target.data.kind === "customer_message") ports.go.customerMessage(target.data.messageId);
    else ports.go.automaticReplies();
    return "opened";
  }
  if (destination.target === "order") {
    const target = await ports.resolveTarget(destination.messageId);
    if (!target.success) return "failed";
    if (!(await ports.confirmDiscard())) return "cancelled";
    if (target.data.kind === "order") ports.go.order(target.data.orderId);
    else ports.go.customerMessage(destination.messageId);
    return "opened";
  }
  const chat = await ports.findChatOfMessage(destination.messageId);
  if (!chat.success) return "failed";
  if (!(await ports.confirmDiscard())) return "cancelled";
  if (chat.data === null) {
    ports.go.chatsList("chat_missing");
    return "chat_missing";
  }
  ports.go.chat(chat.data, destination.messageId);
  return "opened";
}

export type PendingNotice = Readonly<{ kind: "open"; destination: NoticeDestination }> | Readonly<{ kind: "home" }>;

export type NoticeInbox = Readonly<{
  /** Keeps the destination in memory (the newest wins) until a session can open it. */
  hold: (destination: NoticeDestination) => void;
  /** Calls back after a destination is held; returns the unsubscribe. */
  subscribe: (listener: () => void) => () => void;
  /**
   * With no session the destination stays held; with one it is consumed: opened for its own company,
   * Home otherwise. A destination of the session's company that `canOpen` rejects stays held.
   */
  settle: (session: NoticeSession, canOpen?: (destination: NoticeDestination) => boolean) => PendingNotice | null;
}>;

export function createNoticeInbox(): NoticeInbox {
  let held: NoticeDestination | null = null;
  const listeners = new Set<() => void>();
  return {
    hold: (destination) => { held = destination; listeners.forEach((listener) => listener()); },
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    settle: (session, canOpen = () => true) => {
      if (held === null || session === null) return null;
      const destination = held;
      if (destination.companyId !== session.companyId) { held = null; return { kind: "home" }; }
      if (!canOpen(destination)) return null;
      held = null;
      return { kind: "open", destination };
    },
  };
}
