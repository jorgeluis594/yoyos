import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState, Platform } from "react-native";
import type { WhatsAppRuntime } from "@mobile/features/whatsapp/composition";
import { useAccess } from "@mobile/features/users/presentation/access-provider";
import type { ConnectionView } from "@mobile/features/whatsapp/domain/screen-state";
import { initialWhatsAppStatus, toWhatsAppStatus, type WhatsAppStatus } from "@mobile/features/whatsapp/presentation/whatsapp-status";

type WhatsAppContextValue = Readonly<{
  runtime: WhatsAppRuntime | null;
  status: WhatsAppStatus;
  /** Re-reads the link and the unsynced counter after an operation changed them. */
  refresh: () => Promise<void>;
  /** Increments after stored messages changed, so lists know when to reload. */
  messagesVersion: number;
  /** The business's official connection, kept in memory. */
  connection: ConnectionView;
  /** Reads it again, keeping what is shown if that fails. */
  reloadConnection: () => Promise<void>;
}>;

const changeRefreshDelayMs = 250;

const WhatsAppContext = createContext<WhatsAppContextValue | null>(null);

type Props = Readonly<{ getRuntime: () => Promise<WhatsAppRuntime>; children?: ReactNode }>;

/**
 * Binds message reception to the Yoyos session: it starts when a user with a company is signed in
 * and stops, without logging out of WhatsApp, when the session ends (UC-07).
 */
export function WhatsAppProvider({ getRuntime, children }: Props) {
  const { state } = useAccess();
  const companyId = state.status === "ready" ? state.company.id : null;
  const userId = state.status === "ready" ? state.user.id : null;
  const historyAllowed = state.status === "ready" && state.features.includes("whatsapp_history");
  const officialAllowed = state.status === "ready" && state.features.includes("official_whatsapp");
  const [runtime, setRuntime] = useState<WhatsAppRuntime | null>(null);
  const [status, setStatus] = useState<WhatsAppStatus>(initialWhatsAppStatus);
  const [messagesVersion, setMessagesVersion] = useState(0);
  const [loaded, setLoaded] = useState<Readonly<{ companyId: string; view: ConnectionView }> | null>(null);
  const current = useRef<{ runtime: WhatsAppRuntime; companyId: string } | null>(null);
  // Read by the start of reception, which must know it before the first connection is checked.
  const officialRef = useRef(officialAllowed);
  useEffect(() => { officialRef.current = officialAllowed; }, [officialAllowed]);

  const refresh = useCallback(async () => {
    const active = current.current;
    if (!active) return;
    const [link, conversations] = await Promise.all([active.runtime.links.active(), active.runtime.store.listConversations(active.companyId as never)]);
    if (current.current !== active || !link.success) return;
    const unsynced = conversations.success ? conversations.data.reduce((sum, item) => sum + item.unsynced, 0) : 0;
    let linkNumber = link.data?.phoneNumber ?? null;
    if (linkNumber === null && link.data?.accountId) {
      const known = await active.runtime.links.numberOfAccount(link.data.accountId);
      if (current.current !== active) return;
      linkNumber = known.success ? known.data : null;
    }
    setStatus(toWhatsAppStatus({
      activeLink: link.data, companyId: active.companyId, reception: active.runtime.reception.status(), unsynced,
      linkNumber, hasChats: conversations.success && conversations.data.length > 0, numberNotice: active.runtime.numberCheck.rejection(),
    }));
  }, []);

  const reloadConnection = useCallback(async () => {
    const active = current.current;
    if (!active || !officialRef.current) return;
    const { companyId: company, runtime: reader } = active;
    const show = (view: ConnectionView) => setLoaded({ companyId: company, view });
    // A retry after an error shows the indicator again; data already read stays on screen.
    setLoaded((previous) => previous?.companyId === company && previous.view.status === "ready" ? previous : { companyId: company, view: { status: "loading" } });
    const read = await reader.readNumberConnection();
    if (current.current !== active) return;
    if (read.success) show({ status: "ready", connection: read.data });
    else setLoaded((previous) => previous?.companyId === company && previous.view.status === "ready" ? previous : { companyId: company, view: { status: "error" } });
  }, []);

  useEffect(() => {
    if (Platform.OS === "web" || companyId === null || userId === null) return;
    let cancelled = false;
    let unsubscribe = () => undefined as void;
    let unsubscribeChanges = () => undefined as void;
    let unsubscribeRejections = () => undefined as void;
    let pendingRefresh: ReturnType<typeof setTimeout> | null = null;
    let appStateSubscription: { remove(): void } | null = null;
    void getRuntime().then(async (created) => {
      if (cancelled) return;
      created.setIdentity({ companyId, userId });
      created.setOfficialAllowed(officialRef.current);
      current.current = { runtime: created, companyId };
      setRuntime(created);
      unsubscribe = created.reception.subscribe(() => { void refresh(); });
      // A burst of messages triggers one refresh, not one per message.
      unsubscribeChanges = created.changes.subscribe(() => {
        if (pendingRefresh !== null) return;
        pendingRefresh = setTimeout(() => {
          pendingRefresh = null;
          setMessagesVersion((value) => value + 1);
          void refresh();
        }, changeRefreshDelayMs);
      });
      // A link the app ended by itself: the screen says why, and the connection may be news too.
      unsubscribeRejections = created.numberCheck.subscribe(() => { void refresh(); void reloadConnection(); });
      appStateSubscription = AppState.addEventListener("change", (next) => {
        if (next !== "active") return;
        void reloadConnection();
        void created.reception.signedIn().then(() => refresh());
      });
      await created.reception.signedIn();
      await refresh();
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      unsubscribe();
      unsubscribeChanges();
      unsubscribeRejections();
      if (pendingRefresh !== null) clearTimeout(pendingRefresh);
      appStateSubscription?.remove();
      const active = current.current;
      current.current = null;
      setRuntime(null);
      setStatus(initialWhatsAppStatus);
      if (active) {
        // signedOut stops sync and reception synchronously; the identity is cleared right after so a later sign-in is not affected.
        void active.runtime.reception.signedOut();
        active.runtime.setIdentity(null);
      }
    };
  }, [companyId, userId, getRuntime, refresh, reloadConnection]);

  // Its own effect: a feature change must not restart reception.
  useEffect(() => { runtime?.setHistoryAllowed(historyAllowed); }, [runtime, historyAllowed]);
  useEffect(() => {
    runtime?.setOfficialAllowed(officialAllowed);
    void reloadConnection();
  }, [runtime, officialAllowed, reloadConnection]);

  const connection = useMemo<ConnectionView>(() => !officialAllowed ? { status: "off" }
    : loaded !== null && loaded.companyId === companyId ? loaded.view : { status: "loading" }, [officialAllowed, loaded, companyId]);

  const value = useMemo(() => ({ runtime, status, refresh, messagesVersion, connection, reloadConnection }), [runtime, status, refresh, messagesVersion, connection, reloadConnection]);
  return <WhatsAppContext.Provider value={value}>{children}</WhatsAppContext.Provider>;
}

export function useWhatsApp(): WhatsAppContextValue {
  const value = useContext(WhatsAppContext);
  if (!value) throw new Error("useWhatsApp must be used inside WhatsAppProvider");
  return value;
}
