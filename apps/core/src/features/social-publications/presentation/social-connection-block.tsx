import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CircleCheck, CircleAlert, Info, Loader2, TriangleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { describeUpdate } from "./connection-update-time";
import type { SocialConnectionJson } from "./social-connection-json";

export type DisconnectOutcome = "disconnected" | "failed";

export type SocialConnectionBlockProps = {
  connection: SocialConnectionJson;
  /** Where focus lands after a successful disconnect or Cerrar: the screen owns it because this block may unmount. */
  focusRef?: (node: HTMLElement | null) => void;
  /** False on a load that shows a return result: the same news is not read twice. */
  announce: boolean;
  connecting: boolean;
  onConnect: () => void;
  disconnecting: boolean;
  disconnectOutcome: DisconnectOutcome | null;
  onDisconnect: () => void;
  onRetry: () => void;
  retrying: boolean;
  now?: Date;
};

type Look = { variant: "default" | "info" | "warning" | "destructive"; Icon: typeof Info; title: string; text: string | null };

function useLook(connection: SocialConnectionJson, now: Date): Look {
  const { t, i18n } = useTranslation();
  if (connection.state === "unreadable") return { variant: "destructive", Icon: CircleAlert, title: t("socialConnection.block.unreadable"), text: null };
  if (connection.state === "not_connected") return { variant: "default", Icon: Info, title: t("socialConnection.block.notConnectedTitle"), text: t("socialConnection.block.notConnectedText") };
  const name = connection.displayName;
  if (connection.state === "reconnect") return { variant: "warning", Icon: TriangleAlert, title: t("socialConnection.block.reconnectTitle"), text: t("socialConnection.block.reconnectText", { name }) };
  const imported = connection.import;
  if (imported.kind === "first_running") return { variant: "info", Icon: Loader2, title: t("socialConnection.block.firstRunningTitle"), text: t("socialConnection.block.firstRunningText", { name }) };
  if (imported.kind === "first_failed") return { variant: "warning", Icon: TriangleAlert, title: t("socialConnection.block.firstFailedTitle"), text: t("socialConnection.block.firstFailedText", { name }) };
  if (imported.kind === "update_failed") {
    const last = describeUpdate(new Date(imported.lastSucceededAt), now, i18n.language);
    return { variant: "warning", Icon: TriangleAlert, title: t("socialConnection.block.updateFailedTitle"), text: t("socialConnection.block.updateFailedText", { name, date: last.date, time: last.time }) };
  }
  const update = describeUpdate(new Date(imported.at), now, i18n.language);
  return { variant: "default", Icon: CircleCheck, title: t("socialConnection.block.updatedTitle"),
    text: update.today ? t("socialConnection.block.updatedToday", { name, time: update.time }) : t("socialConnection.block.updatedOn", { name, date: update.date, time: update.time }) };
}

export function ConnectButton({ label, connecting, onConnect, variant = "default", focusRef }: { label: string; connecting: boolean; onConnect: () => void; variant?: "default" | "outline"; focusRef?: (node: HTMLElement | null) => void }) {
  const { t } = useTranslation();
  return (
    <Button type="button" variant={variant} className="min-h-touch" disabled={connecting} aria-busy={connecting} data-connect ref={focusRef} onClick={onConnect}>
      {connecting && <Loader2 className="animate-spin" aria-hidden="true" />}
      {connecting ? t("socialConnection.connecting") : label}
    </Button>
  );
}

/** The connection block: one panel Alert with its icon, title, one line of text and its actions, plus the disconnect confirmation. */
export function SocialConnectionBlock({ connection, focusRef, announce, connecting, onConnect, disconnecting, disconnectOutcome, onDisconnect, onRetry, retrying, now = new Date() }: SocialConnectionBlockProps) {
  const { t } = useTranslation();
  const look = useLook(connection, now);
  const [asking, setAsking] = useState(false);
  const disconnectButton = useRef<HTMLButtonElement>(null);
  const confirmed = useRef(false);

  // The answer closes the confirmation (state adjusted while rendering). A failure returns focus to Desconectar; after a success the screen focuses its destination.
  const [handled, setHandled] = useState(disconnectOutcome);
  if (disconnectOutcome !== handled) { setHandled(disconnectOutcome); if (disconnectOutcome !== null) setAsking(false); }
  useEffect(() => {
    if (disconnectOutcome === "failed") queueMicrotask(() => disconnectButton.current?.focus());
  }, [disconnectOutcome]);

  const canDisconnect = connection.state === "connected" || connection.state === "reconnect";
  const Icon = look.Icon;
  return (
    <section ref={focusRef} tabIndex={-1} aria-label={t("socialConnection.region")} data-slot="social-connection" className="flex flex-col gap-3 outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {disconnectOutcome === "failed" && (
        <Alert variant="destructive" data-slot="disconnect-failed">
          <CircleAlert aria-hidden="true" />
          <AlertDescription>{t("socialConnection.disconnectFailed")}</AlertDescription>
        </Alert>
      )}
      <Alert variant={look.variant} {...(announce ? {} : { role: "presentation" })}>
        <Icon aria-hidden="true" className={connection.state === "connected" && connection.import.kind === "first_running" ? "animate-spin" : undefined} />
        <AlertTitle>{look.title}</AlertTitle>
        {look.text !== null && <AlertDescription>{look.text}</AlertDescription>}
        <div className="col-start-2 mt-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {connection.state === "unreadable" && (
            <Button type="button" variant="outline" className="min-h-touch" disabled={retrying} aria-busy={retrying} onClick={onRetry}>
              {retrying && <Loader2 className="animate-spin" aria-hidden="true" />}
              {t("socialConnection.retry")}
            </Button>
          )}
          {connection.state === "not_connected" && <ConnectButton label={t("socialConnection.connect")} connecting={connecting} onConnect={onConnect} variant="outline" />}
          {connection.state === "reconnect" && <ConnectButton label={t("socialConnection.reconnect")} connecting={connecting} onConnect={onConnect} />}
          {canDisconnect && (
            <Button ref={disconnectButton} type="button" variant="outline" className="min-h-touch" data-disconnect onClick={() => setAsking(true)}>{t("socialConnection.disconnect")}</Button>
          )}
        </div>
      </Alert>
      <Dialog open={asking} onOpenChange={(open) => { if (!open && !disconnecting) setAsking(false); }}>
        <DialogContent onCloseAutoFocus={(event) => {
          // No trigger element owns this dialog, so Radix would leave focus on the body: Mantener conectado and Escape return it to Desconectar; a confirmed disconnect is the screen's to focus.
          event.preventDefault();
          if (!confirmed.current) disconnectButton.current?.focus();
          confirmed.current = false;
        }}>
          <DialogHeader>
            <DialogTitle>{t("socialConnection.modal.title")}</DialogTitle>
            <DialogDescription>{t("socialConnection.modal.body")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-touch" disabled={disconnecting} onClick={() => setAsking(false)}>{t("socialConnection.modal.keep")}</Button>
            <Button type="button" variant="destructive" className="min-h-touch" disabled={disconnecting} aria-busy={disconnecting} onClick={() => { confirmed.current = true; onDisconnect(); }}>
              {disconnecting && <Loader2 className="animate-spin" aria-hidden="true" />}
              {disconnecting ? t("socialConnection.modal.disconnecting") : t("socialConnection.modal.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
