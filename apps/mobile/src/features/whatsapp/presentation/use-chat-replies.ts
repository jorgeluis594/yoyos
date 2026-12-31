import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import type { ChatReply } from "@mobile/features/whatsapp/domain/chat-replies";
import type { CompanyId } from "@mobile/features/whatsapp/domain/ids";
import { chatOrdersRefreshMs } from "@mobile/features/whatsapp/presentation/use-chat-orders";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { Result } from "@shared/result";

export type ChatRepliesLoader = (coreMessageIds: readonly string[]) => Promise<Result<readonly ChatReply[], TransportError>>;

const isForeground = (state: string | null | undefined) => state !== "background" && state !== "inactive";
const nothing: Readonly<{ companyId: CompanyId | null; replies: readonly ChatReply[] }> = { companyId: null, replies: [] };

/**
 * The replies to these messages, with the triggers of `useChatPendings`: open, focus, foreground, every 30 s and, with `onNewIds`,
 * when other messages show. One request runs at a time and a failure keeps what is shown. A null loader asks nothing.
 */
export function useChatReplies(load: ChatRepliesLoader | null, companyId: CompanyId | null, coreIds: readonly string[], focused: boolean,
  { onNewIds }: Readonly<{ onNewIds: boolean }> = { onNewIds: true }): readonly ChatReply[] {
  const [shown, setShown] = useState(nothing);
  const key = coreIds.join(",");
  const latest = useRef({ load, key, companyId });
  useEffect(() => { latest.current = { load, key, companyId }; }, [load, key, companyId]);
  const running = useRef(false);
  const again = useRef(false);
  const [active, setActive] = useState(isForeground(AppState.currentState));

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => setActive(isForeground(state)));
    return () => subscription.remove();
  }, []);

  const refresh = useCallback(async () => {
    if (running.current) { again.current = true; return; }
    running.current = true;
    do {
      again.current = false;
      const { load: loader, key: ids, companyId: forCompany } = latest.current;
      if (!loader || forCompany === null || ids === "") break;
      const answer = await loader(ids.split(","));
      // An answer for another company is dropped: the trigger of the new one already waits.
      if (answer.success && latest.current.companyId === forCompany) setShown({ companyId: forCompany, replies: answer.data });
    } while (again.current);
    running.current = false;
  }, []);

  const ready = load !== null && companyId !== null && focused && active && key !== "";
  const trigger = onNewIds ? key : "";
  useEffect(() => {
    if (!ready) return;
    void refresh();
    const timer = setInterval(() => void refresh(), chatOrdersRefreshMs);
    return () => clearInterval(timer);
  }, [ready, companyId, trigger, refresh]);

  return load !== null && shown.companyId === companyId ? shown.replies : nothing.replies;
}
