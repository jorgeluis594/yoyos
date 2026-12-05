import { Suspense, use, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Skeleton } from "@core/app/components/ui/skeleton";
import type { PublicationWeeksJson } from "./publication-weeks-json";
import { PublicationWeeksChart } from "./publication-weeks-chart";
import { PublicationWeeksTable } from "./publication-weeks-table";
import { useFocusDestination } from "./use-focus-destination";
import { useWeekSelection } from "./use-week-selection";
import { formatAvailableFrom } from "./week-labels";
import { ConnectResultAlert } from "./connect-result-alert";
import { ConnectButton, DisconnectFailedAlert, isCompactConnection, SocialConnectionBlock, SocialConnectionChip, type DisconnectOutcome } from "./social-connection-block";
import type { ConnectResultCode, SocialConnectionJson } from "./social-connection-json";

/** What the screen needs to show and drive the store's connection; the route owns the requests. */
export type ConnectionControls = {
  state: SocialConnectionJson;
  /** The return from the network, or the connect action's own failure; shown once and closed with Cerrar. */
  result: ConnectResultCode | null;
  onConnect: () => void;
  connecting: boolean;
  onDisconnect: () => void;
  disconnecting: boolean;
  disconnectOutcome: DisconnectOutcome | null;
  now?: Date;
};

export type PublicationWeeksScreenProps = {
  weeks: Promise<PublicationWeeksJson>;
  onRetry: () => void;
  retrying: boolean;
  connection: ConnectionControls;
};

type Weeks = Extract<PublicationWeeksJson, { state: "weeks" }>;

function WeeksSkeleton() {
  const { t } = useTranslation();
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-section">
      <span className="sr-only">{t("publicationWeeks.loading")}</span>
      <div aria-hidden="true" className="flex flex-col gap-4">
        <Skeleton className="h-6 w-2/3 max-w-md" />
        <Skeleton className="h-72 w-full" />
        <div className="flex flex-col gap-2">{[0, 1, 2, 3, 4].map((row) => <Skeleton key={row} className="h-10 w-full" />)}</div>
      </div>
    </div>
  );
}

function Message({ children }: { children: string }) {
  return <p className="max-w-reader text-muted-foreground">{children}</p>;
}

function Footnote({ viewsShown, linkNoticeShown }: Pick<Weeks, "viewsShown" | "linkNoticeShown">) {
  const { t } = useTranslation();
  const lines: ("publications" | "views" | "newChats" | "sales" | "salesPerChat" | "link")[] = ["publications", ...(viewsShown ? ["views" as const] : []), "newChats", "sales", "salesPerChat", ...(linkNoticeShown ? ["link" as const] : [])];
  return (
    <ul data-slot="week-footnote" className="flex flex-col gap-1 text-sm text-muted-foreground">
      {lines.map((line) => <li key={line}>{t(`publicationWeeks.footnote.${line}`)}</li>)}
    </ul>
  );
}

function WeeksView({ weeks, viewsShown, linkNoticeShown }: Weeks) {
  const { t } = useTranslation();
  const { selection, select, clear, enter, leave } = useWeekSelection();
  return (
    <div className="flex flex-col gap-section">
      <section className="flex flex-col gap-4">
        <div>
          <h2 className="text-lg font-semibold">{t("publicationWeeks.chartTitle")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("publicationWeeks.chartNote")}</p>
        </div>
        <PublicationWeeksChart weeks={weeks} viewsShown={viewsShown} selection={selection} onSelect={select} onClear={clear} onEnter={enter} onLeave={leave} />
      </section>
      <PublicationWeeksTable weeks={weeks} viewsShown={viewsShown} selection={selection} onSelect={select} onClear={clear} />
      <Footnote viewsShown={viewsShown} linkNoticeShown={linkNoticeShown} />
    </div>
  );
}

function Failed({ onRetry, retrying }: Pick<PublicationWeeksScreenProps, "onRetry" | "retrying">) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-section">
      <Alert variant="destructive">
        <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
          {t("publicationWeeks.failed")}
          <Button type="button" variant="outline" disabled={retrying} aria-busy={retrying} onClick={onRetry}>
            {retrying && <Loader2 className="animate-spin" aria-hidden="true" />}
            {t("publicationWeeks.retry")}
          </Button>
        </AlertDescription>
      </Alert>
      {retrying && <WeeksSkeleton />}
    </div>
  );
}

// The stream's own timeout rejects the promise while the read budget is longer: a rejection is the failed state.
// Cached per promise because a component that suspends on its first render keeps no state.
const settled = new WeakMap<Promise<PublicationWeeksJson>, Promise<PublicationWeeksJson>>();
function neverRejecting(weeks: Promise<PublicationWeeksJson>) {
  let promise = settled.get(weeks);
  if (!promise) { promise = weeks.catch((): PublicationWeeksJson => ({ state: "failed" })); settled.set(weeks, promise); }
  return promise;
}

function EmptyState({ connection, focusRef }: { connection: ConnectionControls; focusRef: FocusRef }) {
  const { t } = useTranslation();
  const state = connection.state;
  if (state.state === "not_connected") {
    return (
      <div className="flex flex-col items-start gap-3">
        <Message>{t("publicationWeeks.noPublications")}</Message>
        <ConnectButton label={t("socialConnection.connect")} connecting={connection.connecting} onConnect={connection.onConnect} focusRef={focusRef} />
        <p className="max-w-reader text-sm text-muted-foreground">{t("socialConnection.empty.privacy")}</p>
      </div>
    );
  }
  if (state.state === "connected" && state.import.kind === "first_running") return <Message>{t("socialConnection.empty.firstRunning")}</Message>;
  if (state.state === "connected" && (state.import.kind === "updated" || state.import.kind === "update_failed")) return <Message>{t("socialConnection.empty.noVideos")}</Message>;
  return <Message>{t("socialConnection.empty.plain")}</Message>;
}

function WeeksContent({ weeks, onRetry, retrying, connection, focusRef, announce }: PublicationWeeksScreenProps & { focusRef: FocusRef; announce: boolean }) {
  const { t, i18n } = useTranslation();
  const data = use(neverRejecting(weeks));
  if (data.state === "no_publications") return <EmptyState connection={connection} focusRef={focusRef} />;
  const notConnectedBlock = connection.state.state === "not_connected" && (
    <SocialConnectionBlock {...blockProps(connection, announce, focusRef, onRetry, retrying)} />
  );
  return (
    <>
      {notConnectedBlock}
      {data.state === "failed" && <Failed onRetry={onRetry} retrying={retrying} />}
      {data.state === "no_messages" && <Message>{t("publicationWeeks.noMessages")}</Message>}
      {data.state === "not_enough_weeks" && <Message>{t("publicationWeeks.notEnoughWeeks", { date: formatAvailableFrom(data.availableFrom, i18n.language) })}</Message>}
      {data.state === "weeks" && <WeeksView {...data} />}
    </>
  );
}

type FocusRef = (node: HTMLElement | null) => void;

function blockProps(connection: ConnectionControls, announce: boolean, focusRef: FocusRef, onRetry: () => void, retrying: boolean) {
  return {
    connection: connection.state, announce, focusRef, connecting: connection.connecting, onConnect: connection.onConnect,
    disconnecting: connection.disconnecting, disconnectOutcome: connection.disconnectOutcome, onDisconnect: connection.onDisconnect, onRetry, retrying, now: connection.now,
  };
}

/** The weekly view: title and subtitle stay in every state; the loader's promise suspends only the body, never the connection block. */
export function PublicationWeeksScreen(props: PublicationWeeksScreenProps) {
  const { t } = useTranslation();
  const { connection } = props;
  const [shown, setShown] = useState<ConnectResultCode | null>(connection.result);
  // A new result replaces the one on screen, and a successful disconnect removes a «Conectaste» that would contradict the block
  // (state adjusted while rendering, not in an effect).
  const [seen, setSeen] = useState({ result: connection.result, outcome: connection.disconnectOutcome });
  if (connection.result !== seen.result || connection.disconnectOutcome !== seen.outcome) {
    setSeen({ result: connection.result, outcome: connection.disconnectOutcome });
    if (connection.result !== seen.result && connection.result !== null) setShown(connection.result);
    else if (connection.disconnectOutcome === "disconnected" && seen.outcome !== "disconnected") setShown(null);
  }

  // Focus after a disconnect or Cerrar goes to whichever destination is mounted: the header control (healthy Connected), the block, or the empty state's Conectar TikTok when the block is hidden.
  // The destination may mount only after the loader reloads (or after the weeks resolve), so a pending disconnect focuses it on mount.
  const { destination: focusRef, arm, disarm, settle, focusNow } = useFocusDestination();
  useEffect(() => {
    if (connection.disconnectOutcome === "failed") disarm();
    else if (connection.disconnectOutcome === "disconnected") settle();
  }, [connection.disconnectOutcome, disarm, settle]);
  const controls: ConnectionControls = { ...connection, onDisconnect: () => { arm(); connection.onDisconnect(); } };
  const close = () => {
    setShown(null);
    focusNow();
  };
  const announce = shown === null;
  const name = connection.state.state === "connected" ? connection.state.displayName : null;
  const compact = isCompactConnection(connection.state) ? connection.state : null;
  return (
    <div className="flex flex-col gap-section">
      <PageHeader>
        <PageHeader.Heading>
          <PageHeader.Title>{t("publicationWeeks.title")}</PageHeader.Title>
          <PageHeader.Description>{t("publicationWeeks.subtitle")}</PageHeader.Description>
        </PageHeader.Heading>
        {compact && (
          <PageHeader.Actions className="min-w-0 max-w-full">
            <SocialConnectionChip connection={compact} focusRef={focusRef} announce={announce} disconnecting={connection.disconnecting} disconnectOutcome={connection.disconnectOutcome} onDisconnect={controls.onDisconnect} now={connection.now} />
          </PageHeader.Actions>
        )}
      </PageHeader>
      {shown !== null && <ConnectResultAlert result={shown} displayName={name} onClose={close} />}
      <div role="status" className="sr-only" data-slot="connection-announcement">{connection.disconnectOutcome === "disconnected" ? t("socialConnection.disconnected") : ""}</div>
      {connection.disconnectOutcome === "failed" && <DisconnectFailedAlert />}
      {connection.state.state !== "not_connected" && compact === null && <SocialConnectionBlock {...blockProps(controls, announce, focusRef, props.onRetry, props.retrying)} />}
      <Suspense fallback={<WeeksSkeleton />}>
        <WeeksContent {...props} connection={controls} focusRef={focusRef} announce={announce} />
      </Suspense>
    </div>
  );
}
