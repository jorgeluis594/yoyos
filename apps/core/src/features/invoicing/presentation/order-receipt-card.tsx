import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Check, CircleHelp, Clock, X } from "lucide-react";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { TextLink } from "@core/app/components/ui/text-link";
import { IssueReceiptDialog } from "@core/src/features/invoicing/presentation/issue-receipt-dialog";
import { receiptNumberOf } from "@core/src/features/invoicing/presentation/receipt-lock-label";
import type { ReceiptCardJson } from "@core/src/features/invoicing/presentation/receipt-card-json";
import type { ReceiptApi, ReceiptFile } from "@core/src/features/invoicing/presentation/receipt-client";

type Attempt = Extract<ReceiptCardJson, { kind: "attempt" }>["receipt"];
type Announcement = Readonly<{ id: number; kind: "polite" | "alert"; text: string }>;

/** The card reads again every 10 s while a receipt waits for an answer (initial value, adjustable). */
export const defaultRefreshMs = 10000;

const isUnresolved = (card: ReceiptCardJson | null): boolean => card?.kind === "attempt"
  // «Sin confirmar» whose checks ended says so: nothing the card reads again can change that.
  && (card.receipt.status === "pending" || (card.receipt.status === "unconfirmed" && !card.receipt.checksStopped) || (card.receipt.status === "issued" && card.receipt.taxAuthority?.kind === "pending"));

export type OrderReceiptCardProps = Readonly<{
  /** What the order-detail loader read; `null` when only this card could not be read. */
  card: ReceiptCardJson | null;
  api: ReceiptApi;
  orderCancelled: boolean;
  /** Unsaved edits in the order view: issuing waits for them, like the other immediate actions. */
  unsavedChanges: boolean;
  settingsHref: string;
  money: (amount: number) => string;
  date: (iso: string) => string;
  /** Confirmed payments and the total of the order: below the total, issuing asks for confirmation first. */
  payments: Readonly<{ confirmed: number; total: number }>;
  /** «Entrega por definir»: issuing asks for confirmation first, because the receipt will carry no delivery. */
  deliveryUndefined: boolean;
  /** The card changed (issued, checked or refreshed): the order view reads the order again, because its lock changed. */
  onChange?: (card: ReceiptCardJson) => void;
  refreshMs?: number;
}>;

const badgeOf = {
  pending: { variant: "warning", icon: Clock }, issued: { variant: "success", icon: Check },
  rejected: { variant: "destructive", icon: X }, unconfirmed: { variant: "warning", icon: CircleHelp },
} as const;

/** «Boleta o factura» in «Pedido #N»: its state, its texts, the downloads, the checks and the dialog that issues it. */
export function OrderReceiptCard(props: OrderReceiptCardProps) {
  const { api, orderCancelled, unsavedChanges, settingsHref, money, date, payments, deliveryUndefined, onChange, refreshMs = defaultRefreshMs } = props;
  const { t } = useTranslation();
  const [card, setCard] = useState<ReceiptCardJson | null>(props.card);
  const [seen, setSeen] = useState(props.card);
  const [dialog, setDialog] = useState<Readonly<{ type: "consumer" | "business"; buyer: Attempt["buyer"] | null }> | null>(null);
  const [confirming, setConfirming] = useState<Readonly<{ type: "consumer" | "business"; buyer: Attempt["buyer"] | null }> | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState<ReceiptFile | null>(null);
  const [loadFailed, setLoadFailed] = useState(props.card === null);
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const issueRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const latest = useRef(card);
  const announced = useRef(0);
  // Answers are ordered by the moment their request started: one that started before an adopted one is dropped (a late poll never puts an older state back).
  const started = useRef(0);
  const adopted = useRef(0);

  // A new loader answer (the order view read the order again) replaces what the card shows.
  if (props.card !== seen) { setSeen(props.card); setCard(props.card); setLoadFailed(props.card === null); }
  useEffect(() => { latest.current = card; });
  // The order view read the order again: reads that started before it are older than it.
  useEffect(() => { adopted.current = started.current; }, [props.card]);

  function announce(kind: Announcement["kind"], text: string) { announced.current += 1; setAnnouncement({ id: announced.current, kind, text }); }

  /** Takes a card read later than the one shown, announces what changed in it and tells the order view. */
  function adopt(next: ReceiptCardJson, order: number, silent = false) {
    if (order < adopted.current) return;
    adopted.current = order;
    const before = latest.current;
    setCard(next); setLoadFailed(false);
    if (!silent) announceChange(before, next);
    if (JSON.stringify(before) !== JSON.stringify(next)) onChange?.(next);
  }

  function announceChange(before: ReceiptCardJson | null, next: ReceiptCardJson) {
    if (next.kind !== "attempt") return;
    const was = before?.kind === "attempt" && before.receipt.id === next.receipt.id ? before.receipt : null;
    const { receipt } = next;
    const params = { type: t(`orderReceipt.type.${receipt.receiptKind}`), number: receiptNumberOf(receipt) };
    if (receipt.status === "rejected" && was?.status !== "rejected") announce("alert", t("orderReceipt.announce.rejected", params));
    else if (receipt.status === "issued" && was?.status !== "issued") announce("polite", t("orderReceipt.announce.issued", { type: t(`orderReceipt.typeTitle.${receipt.receiptKind}`) }));
    else if (receipt.status === "issued" && receipt.taxAuthority?.kind === "accepted" && was?.taxAuthority?.kind !== "accepted" && was !== null) announce("polite", t("orderReceipt.announce.accepted", params));
  }

  async function refresh(silent = false) {
    const order = ++started.current;
    const read = await api.read();
    if (read.success) adopt(read.data, order, silent); else if (latest.current === null) setLoadFailed(true);
  }

  // The refresh runs while the tab is visible and one more when it is shown again; hidden tabs never poll.
  const unresolved = isUnresolved(card);
  useEffect(() => {
    if (!unresolved) return;
    const tick = () => { if (document.visibilityState !== "hidden") void refresh(); };
    const timer = setInterval(tick, refreshMs);
    const shown = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", shown);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", shown); };
  }, [unresolved, refreshMs]); // eslint-disable-line react-hooks/exhaustive-deps

  async function check(receipt: Attempt) {
    setChecking(true); setCheckFailed(false);
    const order = ++started.current;
    const answer = await api.check(receipt.id);
    setChecking(false);
    if (answer.success) { adopt(answer.data, order); return; }
    if (answer.error.code === "NOTHING_TO_CHECK") { void refresh(); return; }
    setCheckFailed(true);
  }

  async function download(receipt: Attempt, file: ReceiptFile) {
    setDownloadFailed(null);
    const answer = await api.download(receipt.id, file, `${receiptNumberOf(receipt)}.${file}`);
    if (!answer.success) setDownloadFailed(file);
  }

  const closeConfirm = () => { setConfirming(null); setTimeout(() => issueRef.current?.focus(), 0); };
  const closeDialog = () => { setDialog(null); setTimeout(() => issueRef.current?.focus(), 0); };
  const issued = (next: ReceiptCardJson) => { setDialog(null); adopt(next, ++started.current); setTimeout(() => headingRef.current?.focus(), 0); };
  const alreadyLive = () => { setDialog(null); announce("alert", t("orderReceipt.announce.live")); void refresh(true); setTimeout(() => headingRef.current?.focus(), 0); };

  if (card?.kind === "unavailable") return null;

  const live = <>
    <div aria-live="polite" aria-atomic="true" className="sr-only">{announcement?.kind === "polite" ? announcement.text : ""}</div>
    <div aria-live="assertive" aria-atomic="true" className="sr-only">{announcement?.kind === "alert" ? announcement.text : ""}</div>
  </>;
  const shell = (body: ReactNode) => <Card id="order-receipt" aria-labelledby="order-receipt-title">
    <CardHeader><CardTitle id="order-receipt-title" ref={headingRef} tabIndex={-1} className="outline-none">{t("orderReceipt.title")}</CardTitle></CardHeader>
    <CardContent className="flex flex-col gap-3">{live}{body}</CardContent>
  </Card>;

  if (card === null) return shell(loadFailed ? <div className="flex flex-wrap items-center gap-3">
    <p role="alert" className="text-sm text-destructive">{t("orderReceipt.loadError")}</p>
    <Button type="button" variant="outline" className="min-h-touch" onClick={() => void refresh()}>{t("orderReceipt.retry")}</Button></div> : null);

  const blockedBy = card.kind === "none" || card.kind === "attempt" ? card.blocking : null;
  const reasons = [
    ...(payments.confirmed < payments.total ? [t("orderReceipt.confirm.unpaid", { paid: money(payments.confirmed), total: money(payments.total) })] : []),
    ...(deliveryUndefined ? [t("orderReceipt.confirm.noDelivery")] : []),
    ...(orderCancelled ? [t("orderReceipt.confirm.cancelled")] : []),
  ];
  const issueDisabled = blockedBy !== null || unsavedChanges;
  const issueButton = (label: string, type: "consumer" | "business" = "consumer", buyer: Attempt["buyer"] | null = null) => <>
    <Button ref={issueRef} type="button" className="min-h-touch w-fit aria-disabled:cursor-not-allowed aria-disabled:opacity-50" aria-disabled={issueDisabled || undefined}
      aria-describedby={issueDisabled ? "order-receipt-note" : undefined} onClick={() => { if (issueDisabled) return; if (reasons.length > 0) setConfirming({ type, buyer }); else setDialog({ type, buyer }); }}>{label}</Button>
    {issueDisabled && <div id="order-receipt-note">{blockNote(blockedBy)}</div>}
  </>;
  function blockNote(block: typeof blockedBy): ReactNode {
    if (block === "nothing_to_invoice") return <p className="text-sm text-muted-foreground">{t("orderReceipt.nothingToInvoice")}</p>;
    if (block === null && unsavedChanges) return <p className="text-sm text-muted-foreground">{t("orderReceipt.unsaved")}</p>;
    return null;
  }
  const unpaidView = confirming && <Dialog open onOpenChange={(open) => { if (!open) closeConfirm(); }}>
    <DialogContent className="max-w-md">
      <DialogHeader><DialogTitle>{t("orderReceipt.confirm.title")}</DialogTitle>
        <DialogDescription asChild><div className="grid gap-2">{reasons.map((reason) => <p key={reason}>{reason}</p>)}</div></DialogDescription></DialogHeader>
      <DialogFooter>
        <Button type="button" variant="outline" className="min-h-touch" onClick={closeConfirm}>{t("orderReceipt.confirm.back")}</Button>
        <Button type="button" className="min-h-touch" onClick={() => { setDialog(confirming); setConfirming(null); }}>{t("orderReceipt.confirm.confirm")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
  const dialogView = <>{unpaidView}{dialog && <IssueReceiptDialog api={api} initialType={dialog.type} initialBuyer={dialog.buyer} settingsHref={settingsHref} money={money}
    onCancel={closeDialog} onIssued={issued} onAlreadyLive={alreadyLive} />}</>;

  if (card.kind === "no_profile") return shell(<>
    <p className="text-sm">{t("orderReceipt.noProfile")}</p>
    <TextLink asChild><a href={settingsHref} className="inline-flex min-h-touch items-center">{t("orderReceipt.configure")}</a></TextLink></>);

  if (card.kind === "none") return shell(<>
    <p className="text-sm">{t("orderReceipt.none")}</p>
    {issueButton(t("orderReceipt.issue"))}
    {dialogView}
  </>);

  const { receipt } = card;
  const badge = badgeOf[receipt.status];
  const type = t(`orderReceipt.type.${receipt.receiptKind}`);
  const number = receiptNumberOf(receipt);
  const typeParams = { type, number };
  const buyer = receipt.buyer.kind === "anonymous" ? t("orderReceipt.buyer.anonymous")
    : receipt.buyer.kind === "person" ? t("orderReceipt.buyer.person", { document: t(`orderReceipt.buyer.${receipt.buyer.document.type}`), number: receipt.buyer.document.number, name: receipt.buyer.name })
    : t("orderReceipt.buyer.business", { taxId: receipt.buyer.taxId, legalName: receipt.buyer.legalName });
  const taxAuthority = receipt.taxAuthority;
  const taxAuthorityLine = taxAuthority === null ? null : taxAuthority.kind === "accepted" ? t("orderReceipt.taxAuthority.accepted") : taxAuthority.kind === "pending" ? t("orderReceipt.taxAuthority.pending")
    : taxAuthority.kind === "stopped" ? t("orderReceipt.taxAuthority.stopped") : t("orderReceipt.taxAuthority.voided");
  const checkButton = <Button type="button" variant="outline" className="min-h-touch w-fit" disabled={checking} aria-busy={checking || undefined} onClick={() => void check(receipt)}>
    {t(checking ? "orderReceipt.checking" : "orderReceipt.checkNow")}</Button>;
  const showCheck = receipt.status === "unconfirmed" || (receipt.status === "issued" && (taxAuthority?.kind === "pending" || taxAuthority?.kind === "stopped"));
  const canDownload = receipt.status === "issued";
  const typeOf = (file: ReceiptFile) => file.toUpperCase();

  return shell(<>
    <div className="flex flex-wrap items-center gap-2">
      <p className="font-medium">{t("orderReceipt.heading", { type: t(`orderReceipt.typeTitle.${receipt.receiptKind}`), number })}</p>
      <span aria-hidden="true">·</span>
      <Badge variant={badge.variant}><badge.icon aria-hidden="true" />{t(`orderReceipt.status.${receipt.status}`)}</Badge>
      {receipt.status === "issued" && receipt.issuedAt && <span className="text-sm text-muted-foreground">{t("orderReceipt.issuedOn", { date: date(receipt.issuedAt) })}</span>}
    </div>
    {receipt.status === "pending" && <p className="text-sm text-muted-foreground">{t("orderReceipt.sending", { type })}</p>}
    {receipt.status === "unconfirmed" && <>
      <p className="text-sm">{t(receipt.checksStopped ? "orderReceipt.checksStopped" : "orderReceipt.unconfirmed")}</p>
    </>}
    {receipt.status === "issued" && <>
      <p className="text-sm">{buyer}</p>
      <p className="text-sm tabular-nums">{t("orderReceipt.totals", { taxable: money(receipt.totals.taxable), tax: money(receipt.totals.tax), total: money(receipt.totals.total) })}</p>
      {taxAuthorityLine && <p className="text-sm">{taxAuthorityLine}{taxAuthority && taxAuthority.description && taxAuthority.kind !== "pending" && taxAuthority.kind !== "stopped" ? <span className="text-muted-foreground"> · {taxAuthority.description}</span> : null}</p>}
    </>}
    {receipt.status === "rejected" && receipt.rejection && <>
      {receipt.rejection.reason === "tax_authority_rejected"
        ? <Alert variant="destructive"><AlertDescription>{t("orderReceipt.rejection.tax_authority_rejected", typeParams)}</AlertDescription></Alert>
        : <p className="text-sm">{t(`orderReceipt.rejection.${receipt.rejection.reason}`, typeParams)}</p>}
      {receipt.rejection.providerMessage && <p className="text-sm text-muted-foreground">{t("orderReceipt.detail", { message: receipt.rejection.providerMessage })}</p>}
      {receipt.rejection.reason === "duplicate_number" && <TextLink asChild><a href={settingsHref} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-touch w-fit items-center">{t("orderReceipt.configure")}</a></TextLink>}
    </>}
    {canDownload && <div className="flex flex-wrap gap-2">
      {(["pdf", "xml"] as const).map((file) => <Button key={file} type="button" variant="outline" className="min-h-touch" onClick={() => void download(receipt, file)}>{t(file === "pdf" ? "orderReceipt.downloadPdf" : "orderReceipt.downloadXml")}</Button>)}
    </div>}
    {downloadFailed && <p role="alert" className="text-sm text-destructive">{t("orderReceipt.downloadFailed", { file: typeOf(downloadFailed) })}</p>}
    {showCheck && checkButton}
    {checkFailed && <p role="alert" className="text-sm text-destructive">{t("orderReceipt.checkFailed")}</p>}
    {orderCancelled && receipt.status !== "rejected" && <p className="text-sm text-muted-foreground">{t("orderReceipt.cancelledLive", { type })}</p>}
    {receipt.status === "rejected" && (card.canIssueAgain || blockedBy !== null || unsavedChanges
      ? issueButton(t("orderReceipt.issueAgain"), receipt.receiptKind, receipt.buyer) : null)}
    {dialogView}
  </>);
}
