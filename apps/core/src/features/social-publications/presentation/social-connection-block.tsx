import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { CircleAlert, CircleCheck, ChevronDown, Info, Loader2, TriangleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@core/app/components/ui/popover";
import { describeUpdate } from "./connection-update-time";
import type { SocialConnectionJson } from "./social-connection-json";

export type DisconnectOutcome = "disconnected" | "failed";

type Import = Extract<SocialConnectionJson, { state: "connected" }>["import"];
/** The healthy Connected states: they need nothing from the owner, so they are a small control in the page header instead of a block. */
export type CompactConnection = { state: "connected"; displayName: string; import: Extract<Import, { kind: "updated" | "first_running" }> };

export function isCompactConnection(connection: SocialConnectionJson): connection is CompactConnection {
  return connection.state === "connected" && (connection.import.kind === "updated" || connection.import.kind === "first_running");
}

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
  if (imported.kind === "update_failed") {
    const last = describeUpdate(new Date(imported.lastSucceededAt), now, i18n.language);
    return { variant: "warning", Icon: TriangleAlert, title: t("socialConnection.block.updateFailedTitle"), text: t("socialConnection.block.updateFailedText", { name, date: last.date, time: last.time }) };
  }
  // The healthy states are the header control; this is first_failed.
  return { variant: "warning", Icon: TriangleAlert, title: t("socialConnection.block.firstFailedTitle"), text: t("socialConnection.block.firstFailedText", { name }) };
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

/** The failed disconnect's own alert, shown below the header whichever control asked. */
export function DisconnectFailedAlert() {
  const { t } = useTranslation();
  return (
    <Alert variant="destructive" data-slot="disconnect-failed">
      <CircleAlert aria-hidden="true" />
      <AlertDescription>{t("socialConnection.disconnectFailed")}</AlertDescription>
    </Alert>
  );
}

/** The confirmation's state. `returnTo` is the control that asked: Mantener conectado, Escape and a failed disconnect return focus to it; after a success the screen focuses its destination. */
function useDisconnectConfirmation(disconnectOutcome: DisconnectOutcome | null, returnTo: RefObject<HTMLElement | null>) {
  const [asking, setAsking] = useState(false);
  // The answer closes the confirmation (state adjusted while rendering).
  const [handled, setHandled] = useState(disconnectOutcome);
  if (disconnectOutcome !== handled) { setHandled(disconnectOutcome); if (disconnectOutcome !== null) setAsking(false); }
  useEffect(() => {
    if (disconnectOutcome === "failed") queueMicrotask(() => returnTo.current?.focus());
  }, [disconnectOutcome, returnTo]);
  return { asking, setAsking, returnTo };
}
type Confirmation = ReturnType<typeof useDisconnectConfirmation>;

function DisconnectDialog({ confirmation, disconnecting, onDisconnect }: { confirmation: Confirmation; disconnecting: boolean; onDisconnect: () => void }) {
  const { t } = useTranslation();
  const { asking, setAsking, returnTo } = confirmation;
  const confirmedRef = useRef(false);
  return (
    <Dialog open={asking} onOpenChange={(open) => { if (!open && !disconnecting) setAsking(false); }}>
      <DialogContent onCloseAutoFocus={(event) => {
        // No trigger element owns this dialog, so Radix would leave focus on the body: Mantener conectado and Escape return it to the control that asked; a confirmed disconnect is the screen's to focus.
        event.preventDefault();
        if (!confirmedRef.current) returnTo.current?.focus();
        confirmedRef.current = false;
      }}>
        <DialogHeader>
          <DialogTitle>{t("socialConnection.modal.title")}</DialogTitle>
          <DialogDescription>{t("socialConnection.modal.body")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-touch" disabled={disconnecting} onClick={() => setAsking(false)}>{t("socialConnection.modal.keep")}</Button>
          <Button type="button" variant="destructive" className="min-h-touch" disabled={disconnecting} aria-busy={disconnecting} onClick={() => { confirmedRef.current = true; onDisconnect(); }}>
            {disconnecting && <Loader2 className="animate-spin" aria-hidden="true" />}
            {disconnecting ? t("socialConnection.modal.disconnecting") : t("socialConnection.modal.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export type SocialConnectionChipProps = Pick<SocialConnectionBlockProps, "focusRef" | "announce" | "disconnecting" | "disconnectOutcome" | "onDisconnect" | "now"> & { connection: CompactConnection };

/**
 * The healthy connection as a small control for the page header: «TikTok · name» opens a panel with the last update and Desconectar.
 * While the first import runs the control shows progress and the same line is announced once when the page loads in that state.
 */
export function SocialConnectionChip({ connection, focusRef, announce, disconnecting, disconnectOutcome, onDisconnect, now = new Date() }: SocialConnectionChipProps) {
  const { t, i18n } = useTranslation();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const setTrigger = useCallback((node: HTMLButtonElement | null) => { trigger.current = node; focusRef?.(node); }, [focusRef]);
  const [open, setOpen] = useState(false);
  const toDialog = useRef(false);
  const confirmation = useDisconnectConfirmation(disconnectOutcome, trigger);
  const name = connection.displayName;
  const importing = connection.import.kind === "first_running";
  const Icon = importing ? Loader2 : CircleCheck;
  let detail: string = t("socialConnection.block.importingHint");
  if (connection.import.kind === "updated") {
    const update = describeUpdate(new Date(connection.import.at), now, i18n.language);
    detail = update.today ? t("socialConnection.block.updatedToday", { time: update.time }) : t("socialConnection.block.updatedOn", { date: update.date, time: update.time });
  }
  return (
    <div data-slot="social-connection-control" className="flex min-w-0 max-w-full">
      {importing && <span role={announce ? "status" : "presentation"} className="sr-only">{t("socialConnection.block.firstRunningTitle")}</span>}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button ref={setTrigger} type="button" variant="outline" className="min-h-touch min-w-0 max-w-full" data-slot="social-connection-chip">
            <Icon aria-hidden="true" className={importing ? "animate-spin text-info" : "text-success"} />
            <span className="min-w-0 truncate">{importing ? t("socialConnection.block.chipImporting") : t("socialConnection.block.chipConnected", { name })}</span>
            <ChevronDown aria-hidden="true" className="text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent aria-label={t("socialConnection.region")} onCloseAutoFocus={(event) => { if (toDialog.current) { event.preventDefault(); toDialog.current = false; } }}>
          <div>
            <p className="font-medium break-words">{name}</p>
            <p className="text-muted-foreground">{detail}</p>
          </div>
          <Button type="button" variant="outline" className="min-h-touch" data-disconnect onClick={() => { toDialog.current = true; confirmation.setAsking(true); setOpen(false); }}>{t("socialConnection.disconnect")}</Button>
        </PopoverContent>
      </Popover>
      <DisconnectDialog confirmation={confirmation} disconnecting={disconnecting} onDisconnect={onDisconnect} />
    </div>
  );
}

/** The connection block for the states that need the owner's attention or action: one compact Alert with its icon, title, one line of text and its actions, plus the disconnect confirmation. */
export function SocialConnectionBlock({ connection, focusRef, announce, connecting, onConnect, disconnecting, disconnectOutcome, onDisconnect, onRetry, retrying, now = new Date() }: SocialConnectionBlockProps) {
  const { t } = useTranslation();
  const look = useLook(connection, now);
  const disconnectButton = useRef<HTMLButtonElement>(null);
  const confirmation = useDisconnectConfirmation(disconnectOutcome, disconnectButton);
  const canDisconnect = connection.state === "connected" || connection.state === "reconnect";
  const Icon = look.Icon;
  return (
    <section ref={focusRef} tabIndex={-1} aria-label={t("socialConnection.region")} data-slot="social-connection" className="flex flex-col gap-3 outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Alert variant={look.variant} className="sm:has-[>svg]:grid-cols-[auto_1fr_auto]" {...(announce ? {} : { role: "presentation" })}>
        <Icon aria-hidden="true" />
        <AlertTitle>{look.title}</AlertTitle>
        {look.text !== null && <AlertDescription>{look.text}</AlertDescription>}
        <div className="col-start-2 mt-2 flex flex-col gap-2 sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:flex-row sm:items-center">
          {connection.state === "unreadable" && (
            <Button type="button" variant="outline" className="min-h-touch" disabled={retrying} aria-busy={retrying} onClick={onRetry}>
              {retrying && <Loader2 className="animate-spin" aria-hidden="true" />}
              {t("socialConnection.retry")}
            </Button>
          )}
          {connection.state === "not_connected" && <ConnectButton label={t("socialConnection.connect")} connecting={connecting} onConnect={onConnect} variant="outline" />}
          {connection.state === "reconnect" && <ConnectButton label={t("socialConnection.reconnect")} connecting={connecting} onConnect={onConnect} />}
          {canDisconnect && (
            <Button ref={disconnectButton} type="button" variant="outline" className="min-h-touch" data-disconnect onClick={() => confirmation.setAsking(true)}>{t("socialConnection.disconnect")}</Button>
          )}
        </div>
      </Alert>
      <DisconnectDialog confirmation={confirmation} disconnecting={disconnecting} onDisconnect={onDisconnect} />
    </section>
  );
}
