import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import type { LoadedChatOrders } from "@mobile/features/whatsapp/application/load-chat-orders";
import type { ChatOrders, OrderMark } from "@mobile/features/whatsapp/domain/chat-orders";
import type { CompanyId, WhatsAppAccountId } from "@mobile/features/whatsapp/domain/ids";
import type { StoredMessage } from "@mobile/features/whatsapp/domain/stored-message";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { Result } from "@shared/result";

/** How often the marks and the strip refresh while the chat is focused and the app is active. */
export const chatOrdersRefreshMs = 30_000;

export type ChatOrdersLoader = (coreMessageIds: readonly string[]) => Promise<Result<LoadedChatOrders, TransportError>>;

/** The state is not always known at start (it can be `unknown`), so only an explicit background counts as inactive. */
const isForeground = (state: string | null | undefined) => state !== "background" && state !== "inactive";

const noOrders: ChatOrders = { marks: new Map(), orderInProgress: null };

/**
 * The core ids of the loaded incoming synced messages of the conversation's account, newest first, with the local message each
 * one is. Outgoing messages never carry a mark, and every chat order has an incoming message, so these ids identify the chat.
 */
export function chatCoreIdsOf(messages: readonly StoredMessage[], accountId: WhatsAppAccountId | null): ReadonlyMap<string, string> {
  const ids = new Map<string, string>();
  if (accountId === null) return ids;
  for (const message of messages) {
    if (message.direction === "incoming" && message.accountId === accountId && message.sync.state === "synced") ids.set(message.sync.coreMessageId, message.id);
  }
  return ids;
}

/**
 * The order marks (by local message id) and the order in progress of the chat. They load when the chat opens, when the set of
 * loaded synced messages changes, when the chat regains focus and every `chatOrdersRefreshMs` while it is focused and the app is
 * active. One request runs at a time: triggers that arrive meanwhile collapse into one follow-up. A failure keeps what is shown.
 */
export function useChatOrders(
  load: ChatOrdersLoader | null,
  companyId: CompanyId | null,
  messages: readonly StoredMessage[],
  accountId: WhatsAppAccountId | null,
  focused: boolean,
): Readonly<{ marks: ReadonlyMap<string, OrderMark>; orderInProgress: ChatOrders["orderInProgress"]; reload: () => Promise<void> }> {
  const [shown, setShown] = useState<Readonly<{ companyId: CompanyId | null; orders: ChatOrders }>>({ companyId: null, orders: noOrders });
  const ids = useMemo(() => chatCoreIdsOf(messages, accountId), [messages, accountId]);
  const key = [...ids.keys()].join(",");
  const latest = useRef({ load, key, companyId });
  useEffect(() => { latest.current = { load, key, companyId }; }, [load, key, companyId]);
  const running = useRef(false);
  const again = useRef(false);
  // Bumped when the chat or the company changes, so an answer for the previous one is dropped.
  const epoch = useRef(0);
  const [active, setActive] = useState(isForeground(AppState.currentState));

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => setActive(isForeground(state)));
    return () => subscription.remove();
  }, []);

  useEffect(() => { epoch.current += 1; running.current = false; again.current = false; }, [companyId]);

  const refresh = useCallback(async () => {
    if (running.current) { again.current = true; return; }
    running.current = true;
    const startedEpoch = epoch.current;
    do {
      again.current = false;
      const { load: loader, key: current, companyId: forCompany } = latest.current;
      if (!loader || current === "") break;
      const answer = await loader(current.split(","));
      if (startedEpoch !== epoch.current) return;
      // A failure keeps what is shown; the next trigger retries.
      if (!answer.success) continue;
      const { orders, failed } = answer.data;
      setShown((previous) => {
        const marks = new Map(orders.marks);
        for (const id of failed) { const kept = previous.orders.marks.get(id); if (kept !== undefined) marks.set(id, kept); }
        return { companyId: forCompany, orders: { marks, orderInProgress: orders.orderInProgress } };
      });
    } while (again.current);
    running.current = false;
  }, []);

  // Opening, a change in the loaded synced messages, regaining focus and the app returning to the foreground.
  useEffect(() => {
    if (companyId === null || !focused || !active || key === "") return;
    void refresh();
  }, [companyId, focused, active, key, refresh]);

  useEffect(() => {
    if (companyId === null || !focused || !active || key === "") return;
    const timer = setInterval(() => void refresh(), chatOrdersRefreshMs);
    return () => clearInterval(timer);
  }, [companyId, focused, active, key, refresh]);

  // What was loaded for another company is never shown.
  const current = shown.companyId === companyId ? shown.orders : noOrders;
  const byLocal = useMemo(() => {
    const marks = new Map<string, OrderMark>();
    for (const [coreId, mark] of current.marks) {
      const localId = ids.get(coreId);
      if (localId !== undefined) marks.set(localId, mark);
    }
    return marks;
  }, [current.marks, ids]);
  return { marks: byLocal, orderInProgress: current.orderInProgress, reload: refresh };
}
