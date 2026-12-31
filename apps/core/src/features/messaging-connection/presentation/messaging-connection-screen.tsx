import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CircleAlert, Loader2, MessageCircle } from "lucide-react";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { Card } from "@core/app/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@core/app/components/ui/empty";
import { PageHeader } from "@core/app/components/ui/page-header";
import { spacedPhone } from "@core/src/shared/presentation/spaced-phone";
import { useFocusDestination } from "@core/src/shared/presentation/use-focus-destination";
import { connectionDate } from "./connection-date";
import type { ConnectionJson } from "./connection-json";

export type ConnectProblem = "not_opened" | "number_taken" | "failed";
export type DisconnectOutcome = "disconnected" | "failed";

export type MessagingConnectionScreenProps = Readonly<{
  connection: ConnectionJson;
  /** The business's name in Yoyos. */
  store: string;
  connecting: boolean;
  connectProblem: ConnectProblem | null;
  onConnect: () => void;
  disconnecting: boolean;
  disconnectOutcome: DisconnectOutcome | null;
  onDisconnect: () => void;
  retrying: boolean;
  onRetry: () => void;
}>;

const problemKeys = { not_opened: "messagingConnection.notOpened", number_taken: "messagingConnection.numberTaken", failed: "messagingConnection.connectFailed" } as const;

function ErrorAlert({ text }: { text: string }) {
  return (
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  );
}

export function MessagingConnectionScreen({ connection, store, connecting, connectProblem, onConnect, disconnecting, disconnectOutcome, onDisconnect, retrying, onRetry }: MessagingConnectionScreenProps) {
  const { t, i18n } = useTranslation();
  const { destination, arm, settle, focusNow } = useFocusDestination();
  const [asking, setAsking] = useState(false);

  // The answer closes the confirmation (state adjusted while rendering).
  const [handled, setHandled] = useState(disconnectOutcome);
  if (disconnectOutcome !== handled) { setHandled(disconnectOutcome); if (disconnectOutcome !== null) setAsking(false); }

  // Focus: a new state's button takes it as it mounts; the same button takes it back once it is enabled again.
  const busy = connecting || disconnecting;
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy) queueMicrotask(settle);
    wasBusy.current = busy;
  }, [busy, settle]);

  const phone = connection.kind === "connected" || connection.kind === "disconnected" ? spacedPhone(connection.phoneNumber) : "";

  // Announced only when the state changes on screen, not when the page opens.
  const [shown, setShown] = useState<{ kind: ConnectionJson["kind"]; announcement: string }>({ kind: connection.kind, announcement: "" });
  if (shown.kind !== connection.kind) {
    const announcement = connection.kind === "connected" ? `${phone} ${t("messagingConnection.connected")}`
      : connection.kind === "disconnected" ? `${phone} ${t("messagingConnection.disconnected")}`
        : connection.kind === "not_connected" ? t("messagingConnection.emptyTitle") : "";
    setShown({ kind: connection.kind, announcement });
  }

  // The state read afterwards wins over an answer: a save whose answer was lost shows «Conectado» and no error.
  const connectError = !connecting && connectProblem !== null && connection.kind !== "connected" ? t(problemKeys[connectProblem]) : null;
  const disconnectError = !disconnecting && disconnectOutcome === "failed" && connection.kind === "connected" ? t("messagingConnection.disconnectFailed") : null;

  const connectButton = (label: string) => (
    <Button ref={destination} type="button" className="min-h-touch w-full px-6 sm:w-auto" disabled={connecting} aria-busy={connecting} onClick={() => { arm(); onConnect(); }}>
      {connecting && <Loader2 className="animate-spin" aria-hidden="true" />}
      {connecting ? t("messagingConnection.connecting") : label}
    </Button>
  );

  return (
    <div className="flex flex-col gap-section">
      <PageHeader>
        <PageHeader.Heading><PageHeader.Title>{t("messagingConnection.title")}</PageHeader.Title></PageHeader.Heading>
      </PageHeader>
      <span role="status" className="sr-only">{shown.announcement}</span>

      {connection.kind === "unreadable" && (
        <div className="flex flex-col items-start gap-3">
          <ErrorAlert text={t("messagingConnection.unreadable")} />
          <Button type="button" variant="outline" className="min-h-touch w-full sm:w-auto" disabled={retrying} aria-busy={retrying} onClick={onRetry}>
            {retrying && <Loader2 className="animate-spin" aria-hidden="true" />}
            {t("messagingConnection.retry")}
          </Button>
        </div>
      )}

      {connection.kind === "not_connected" && (
        <Empty className="min-h-[60dvh] px-0">
          <EmptyHeader>
            <EmptyMedia className="size-14 rounded-full bg-muted text-muted-foreground"><MessageCircle className="size-7" aria-hidden="true" /></EmptyMedia>
            <EmptyTitle className="text-lg font-semibold">{t("messagingConnection.emptyTitle")}</EmptyTitle>
            <EmptyDescription>{t("messagingConnection.emptyText")}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            {connectButton(t("messagingConnection.connect"))}
            {connectError !== null && <ErrorAlert text={connectError} />}
          </EmptyContent>
        </Empty>
      )}

      {(connection.kind === "connected" || connection.kind === "disconnected") && (
        <Card className="flex flex-col gap-3 p-4 sm:px-6 sm:py-5" data-slot="messaging-connection">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <MessageCircle className="hidden size-6 shrink-0 text-muted-foreground min-[400px]:block" aria-hidden="true" />
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex flex-col items-start gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
                  <p className="whitespace-nowrap text-lg font-semibold tabular-nums">{phone}</p>
                  {connection.kind === "connected"
                    ? <Badge variant="success">{t("messagingConnection.connected")}</Badge>
                    : <Badge variant="warning">{t("messagingConnection.disconnected")}</Badge>}
                </div>
                <p className="text-sm text-muted-foreground">
                  {connection.kind === "connected"
                    ? `${store} · ${t("messagingConnection.connectedOn", { date: connectionDate(connection.connectedAt, i18n.language) })}`
                    : t("messagingConnection.cutOn", { date: connectionDate(connection.disconnectedAt, i18n.language) })}
                </p>
              </div>
            </div>
            {connection.kind === "connected"
              ? <Button key="disconnect" ref={destination} type="button" variant="outline" className="min-h-touch w-full px-6 sm:w-auto" onClick={() => setAsking(true)}>{t("messagingConnection.disconnect")}</Button>
              : connectButton(t("messagingConnection.reconnect"))}
          </div>
          {connectError !== null && <ErrorAlert text={connectError} />}
          {disconnectError !== null && <ErrorAlert text={disconnectError} />}
        </Card>
      )}

      <Dialog open={asking} onOpenChange={(open) => { if (!open && !disconnecting) setAsking(false); }}>
        <DialogContent onCloseAutoFocus={(event) => {
          // No trigger element owns this dialog: focus goes to the state's button, the one that asked or, after a disconnection, the new one.
          event.preventDefault();
          focusNow();
        }}>
          <DialogHeader>
            <DialogTitle>{t("messagingConnection.dialog.title")}</DialogTitle>
            <DialogDescription>{t("messagingConnection.dialog.body")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-touch" disabled={disconnecting} onClick={() => setAsking(false)}>{t("messagingConnection.dialog.keep")}</Button>
            <Button type="button" variant="destructive" className="min-h-touch" disabled={disconnecting} aria-busy={disconnecting} onClick={() => { arm(); onDisconnect(); }}>
              {disconnecting && <Loader2 className="animate-spin" aria-hidden="true" />}
              {disconnecting ? t("messagingConnection.dialog.disconnecting") : t("messagingConnection.dialog.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
