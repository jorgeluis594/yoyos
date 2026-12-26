import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import type { LoadedChatPendings, OlderBatches } from "@mobile/features/whatsapp/application/load-chat-pendings";
import type { ChatPendings } from "@mobile/features/whatsapp/domain/chat-pendings";
import type { CompanyId } from "@mobile/features/whatsapp/domain/ids";
import { chatOrdersRefreshMs } from "@mobile/features/whatsapp/presentation/use-chat-orders";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { Result } from "@shared/result";

export type ChatPendingsLoader = (coreMessageIds: readonly string[], older?: OlderBatches) => Promise<Result<LoadedChatPendings, TransportError>>;

/** `unsupported` is a core without the feature: the chat works as before it. */
export type ChatPendingsStatus = "loading" | "known" | "failed" | "unsupported";

const isForeground = (state: string | null | undefined) => state !== "background" && state !== "inactive";

type Shown = Readonly<{ companyId: CompanyId | null; data: ChatPendings | null; key: string; failed: boolean; unsupported: boolean; resolved: ReadonlySet<string> }>;
const nothing: Shown = { companyId: null, data: null, key: "", failed: false, unsupported: false, resolved: new Set() };

/**
 * The products to resolve of the chat, with the triggers of `useChatOrders`. One request runs at a time and the triggers that
 * arrive meanwhile collapse into one follow-up. A failure keeps what was read for the same messages.
 */
export function useChatPendings(load: ChatPendingsLoader | null | undefined, companyId: CompanyId | null, coreIds: ReadonlyMap<string, string>, focused: boolean) {
  const [shown, setShown] = useState<Shown>(nothing);
  const key = [...coreIds.keys()].join(",");
  const latest = useRef({ load, key, companyId });
  useEffect(() => { latest.current = { load, key, companyId }; }, [load, key, companyId]);
  // The read in course, which also covers the triggers that arrive meanwhile.
  const running = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const older = useRef<OlderBatches>(new Map());
  const epoch = useRef(0);
  // Set by a write, also while a read is running: the next read starts without the older batches.
  const dropOlder = useRef(false);
  // Pendings this phone resolved and a read started before knows nothing about.
  const resolved = useRef(new Set<string>());
  const [active, setActive] = useState(isForeground(AppState.currentState));

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => setActive(isForeground(state)));
    return () => subscription.remove();
  }, []);

  useEffect(() => { epoch.current += 1; running.current = null; again.current = false; older.current = new Map(); resolved.current = new Set(); }, [companyId]);

  const refresh = useCallback((): Promise<void> => {
    if (running.current) { again.current = true; return running.current; }
    const read = async () => {
      // Lets `running` be set before anything can end the read.
      await Promise.resolve();
      const startedEpoch = epoch.current;
      do {
        again.current = false;
        const { load: loader, key: current, companyId: forCompany } = latest.current;
        if (!loader || current === "") break;
        const settled = [...resolved.current];
        if (dropOlder.current) { dropOlder.current = false; older.current = new Map(); }
        const answer = await loader(current.split(","), older.current);
        if (startedEpoch !== epoch.current) return;
        if (!answer.success) {
          const unsupported = answer.error.code === "NOT_FOUND";
          setShown((previous) => previous.companyId === forCompany ? { ...previous, failed: true, unsupported } : { ...nothing, companyId: forCompany, failed: true, unsupported });
          continue;
        }
        older.current = answer.data.older;
        for (const id of settled) resolved.current.delete(id);
        setShown({ companyId: forCompany, data: answer.data.pendings, key: current, failed: false, unsupported: false, resolved: new Set(resolved.current) });
      } while (again.current);
      running.current = null;
    };
    const started = read();
    running.current = started;
    return started;
  }, []);

  const ready = companyId !== null && focused && active && key !== "";
  useEffect(() => { if (ready) void refresh(); }, [ready, companyId, key, refresh]);
  useEffect(() => {
    if (!ready) return;
    const timer = setInterval(() => void refresh(), chatOrdersRefreshMs);
    return () => clearInterval(timer);
  }, [ready, companyId, key, refresh]);

  /** After a write of this phone: older batches can have changed, so everything is read again. */
  const reload = useCallback(() => { dropOlder.current = true; return refresh(); }, [refresh]);
  const markResolved = useCallback((pendingId: string) => {
    resolved.current.add(pendingId);
    setShown((previous) => ({ ...previous, resolved: new Set(resolved.current) }));
  }, []);

  const mine = shown.companyId === companyId ? shown : nothing;
  const status: ChatPendingsStatus = load === null || mine.unsupported ? "unsupported"
    : mine.failed && (mine.data === null || mine.key !== key) ? "failed"
    : mine.data === null ? "loading" : "known";
  const current = mine.data?.current && !mine.resolved.has(mine.data.current.id) ? mine.data.current : null;
  const resolutions = useMemo(() => mine.data?.resolutions ?? [], [mine.data]);
  return { status, pendings: mine.data?.pendings ?? [], current, resolutions, reload, markResolved };
}
