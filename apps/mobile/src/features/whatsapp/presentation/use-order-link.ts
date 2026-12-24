import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { useTranslation } from "react-i18next";
import type { ConfirmOrderReviewResponse, OrderReviewResponse } from "@shared/contracts/order-review";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { WhatsAppRuntime } from "@mobile/features/whatsapp/composition";
import type { CompanyId, NativeMessageId, WhatsAppAccountId, WhatsAppChatId } from "@mobile/features/whatsapp/domain/ids";
import type { SendError } from "@mobile/features/whatsapp/domain/outgoing-message";
import { meanwhileText } from "@mobile/features/orders/ui-composition";
import { bandTexts } from "@mobile/features/whatsapp/presentation/connection-band";
import { formatMoney, moneyLocale } from "@mobile/features/whatsapp/presentation/money";

/** How long «Link enviado» stays before **Enviar link** comes back (initial value, adjustable). */
export const linkSentMs = 3000;

/** Where a notice shows: under the order strip, or under the message whose **Reintentar** was tapped. */
export type NoticeTarget = "strip" | NativeMessageId;
/** `storeLink` offers the way to choose the store's link. */
export type LinkNotice = Readonly<{ text: string; tone: "alert" | "polite"; storeLink?: boolean }>;

type Money = OrderAggregateResponse["total"];
type Flow = Readonly<{ target: NoticeTarget; order: OrderAggregateResponse; review: OrderReviewResponse; again: () => Promise<void> }>;

const without = <V,>(map: ReadonlyMap<string, V>, key: string): ReadonlyMap<string, V> => new Map([...map].filter(([id]) => id !== key));

/**
 * **Enviar link** of the chat's order and every **Reintentar**: the progress of the button, what stopped a tap, and the
 * review that has to be confirmed before a link is sent.
 */
export function useOrderLink({ runtime, companyId, chatId, accountId, orderId, messagesVersion, onStarted, onOrdersStale }: Readonly<{
  runtime: WhatsAppRuntime | null;
  companyId: CompanyId | null;
  chatId: WhatsAppChatId | null;
  accountId: WhatsAppAccountId | null;
  /** The order of the strip, or null without one. */
  orderId: string | null;
  messagesVersion: number;
  /** An attempt started: the chat goes to its last message. */
  onStarted: () => void;
  /** The order changed: the strip and the marks have to be read again. */
  onOrdersStale: () => void;
}>) {
  const { t, i18n } = useTranslation();
  // Set before the next render, so a second tap in the same frame is ignored.
  const busy = useRef(new Set<string>());
  const [starting, setStarting] = useState<ReadonlySet<string>>(new Set());
  const [tracked, setTracked] = useState<Readonly<{ orderId: string; messageId: NativeMessageId }> | null>(null);
  const [sentOrder, setSentOrder] = useState<string | null>(null);
  const [notices, setNotices] = useState<ReadonlyMap<string, LinkNotice>>(new Map());
  // What a confirmed review left to say; unlike the others it stays until the seller leaves the chat.
  const [reviewNotes, setReviewNotes] = useState<ReadonlyMap<string, string>>(new Map());
  const [flow, setFlow] = useState<Flow | null>(null);

  const notify = (target: NoticeTarget, notice: LinkNotice) => setNotices((previous) => new Map(previous).set(target, notice));

  const openReview = async (target: NoticeTarget, reviewOrderId: string, again: () => Promise<void>) => {
    const loaded = await runtime?.loadOrderForReview(reviewOrderId);
    if (!loaded) { notify(target, { text: t("checkoutLinkError"), tone: "alert" }); return; }
    setFlow({ target, order: loaded.order, review: loaded.review, again });
  };

  const refused = async (target: NoticeTarget, error: SendError, again: () => Promise<void>) => {
    const number = error.order?.number;
    switch (error.code) {
      case "ALREADY_SENDING": return;
      case "REVIEW_DUE": await openReview(target, error.order!.id, again); return;
      case "ORDER_CANCELLED": notify(target, { text: t("whatsappOrderCancelled", { number }), tone: "alert" }); onOrdersStale(); return;
      case "STORE_LINK_REQUIRED": notify(target, { text: t("checkoutSubdomainRequired"), tone: "polite", storeLink: true }); return;
      case "LINK_UNREADABLE": notify(target, { text: t("checkoutLinkError"), tone: "alert" }); return;
      case "LINK_NO_LONGER_WORKS": notify(target, { text: t("whatsappLinkNoLongerWorks", { number }), tone: "alert" }); return;
      // Blocked buttons cannot be tapped, so sending is unavailable only for a message of the chat's previous number.
      case "SENDING_UNAVAILABLE": notify(target, { text: t(bandTexts.other_number), tone: "alert" }); return;
      default: notify(target, { text: t("whatsappSaveFailed"), tone: "alert" });
    }
  };

  /** One tap of a key at a time; its notice is replaced by this one. */
  const tap = async (key: string, target: NoticeTarget, run: () => Promise<void>) => {
    if (busy.current.has(key)) return;
    busy.current.add(key);
    setStarting((previous) => new Set(previous).add(key));
    setNotices((previous) => without(previous, target));
    try {
      await run();
    } finally {
      busy.current.delete(key);
      setStarting((previous) => new Set([...previous].filter((item) => item !== key)));
    }
  };

  const send = (sendOrderId: string, reviewed = false): Promise<void> => tap(sendOrderId, "strip", async () => {
    if (!runtime || chatId === null) return;
    const result = await runtime.sendOrderLink({ chatId, orderId: sendOrderId, reviewed });
    if (!result.success) { await refused("strip", result.error, () => send(sendOrderId, true)); return; }
    setSentOrder(null);
    setTracked({ orderId: sendOrderId, messageId: result.data.messageId });
    onStarted();
  });

  const retry = (messageId: NativeMessageId, reviewed = false): Promise<void> => tap(messageId, messageId, async () => {
    if (!runtime) return;
    const result = await runtime.retryMessage({ messageId, reviewed });
    if (!result.success) { await refused(messageId, result.error, () => retry(messageId, true)); return; }
    onStarted();
  });

  // A link still being sent when the chat is opened again keeps its button busy.
  useEffect(() => {
    if (!runtime || !companyId || chatId === null || accountId === null || orderId === null) return;
    let cancelled = false;
    void runtime.store.listUnsentLinks(companyId, chatId, accountId, orderId).then((found) => {
      if (cancelled || !found.success) return;
      const sending = found.data.find(({ message }) => message.send.kind === "sending");
      if (sending) setTracked({ orderId, messageId: sending.message.id });
    });
    return () => { cancelled = true; };
  }, [runtime, companyId, chatId, accountId, orderId]);

  useEffect(() => {
    if (!runtime || !companyId || tracked === null) return;
    let cancelled = false;
    void runtime.store.findMessage(companyId, tracked.messageId).then((found) => {
      if (cancelled || !found.success || found.data?.send.kind === "sending") return;
      // A failed message says so itself, under its bubble.
      if (found.data?.send.kind === "sent") {
        setSentOrder(tracked.orderId);
        AccessibilityInfo.announceForAccessibility(t("whatsappLinkSent"));
      }
      setTracked(null);
    });
    return () => { cancelled = true; };
  }, [runtime, companyId, tracked, messagesVersion, t]);

  useEffect(() => {
    if (sentOrder === null) return;
    const timer = setTimeout(() => setSentOrder(null), linkSentMs);
    return () => clearTimeout(timer);
  }, [sentOrder]);

  const reload = useCallback(async () => {
    const loaded = flow && await runtime?.loadOrderForReview(flow.order.id);
    if (!loaded) return null;
    setFlow((previous) => previous && { ...previous, order: loaded.order, review: loaded.review });
    return loaded;
  }, [flow, runtime]);

  const format = (value: Money) => formatMoney(value, moneyLocale(i18n.language));

  const confirmed = (result: ConfirmOrderReviewResponse, shownTotal: Money) => {
    const current = flow;
    setFlow(null);
    if (!current) return;
    const changed = shownTotal.amount !== result.total.amount || shownTotal.currency !== result.total.currency;
    const note = result.changedMeanwhile.length > 0 ? meanwhileText(result.changedMeanwhile, format(result.total), t)
      : changed ? t("orderReview.storedTotal", { total: format(result.total) }) : null;
    if (note !== null) {
      setReviewNotes((previous) => new Map(previous).set(current.target, note));
      AccessibilityInfo.announceForAccessibility(note);
    }
    onOrdersStale();
    void current.again();
  };

  return {
    /** Of the button of the strip's order. */
    phase: orderId === null ? "idle" as const
      : starting.has(orderId) || tracked?.orderId === orderId || (flow?.target === "strip" && flow.order.id === orderId) ? "working" as const
      : sentOrder === orderId ? "sent" as const : "idle" as const,
    send,
    retry,
    notices,
    reviewNotes,
    review: flow && runtime ? {
      order: flow.order,
      review: flow.review,
      format,
      close: () => setFlow(null),
      confirmed,
      reload,
      undo: async (messageId: string, onInDoubt: () => void) => {
        const outcome = await runtime.undoOrderMessage(flow.order.id, messageId, onInDoubt);
        if (outcome.kind === "done") {
          setFlow((previous) => previous && { ...previous, order: outcome.order, review: outcome.review });
          onOrdersStale();
        }
        return outcome;
      },
    } : null,
  };
}
