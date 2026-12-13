import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, FileText, Printer } from "lucide-react";
import type { OrderBilling } from "@shared/orders-billing";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@core/app/components/ui/dropdown-menu";
import { TextLink } from "@core/app/components/ui/text-link";
import { IssueReceiptDialog } from "@core/src/features/invoicing/presentation/issue-receipt-dialog";
import { receiptNumberOf } from "@core/src/features/invoicing/presentation/receipt-lock-label";
import type { ReceiptBuyerJson, ReceiptCardJson } from "@core/src/features/invoicing/presentation/receipt-card-json";
import type { ReceiptApi, ReceiptFile } from "@core/src/features/invoicing/presentation/receipt-client";

type Attempt = Extract<ReceiptCardJson, { kind: "attempt" }>["receipt"];
type ReceiptKind = "consumer" | "business";
type Announcement = Readonly<{ id: number; kind: "polite" | "alert"; text: string }>;
type Issuing = Readonly<{ type: ReceiptKind; buyer: ReceiptBuyerJson | null }>;
type ButtonKey = "orderReceipt.header.issue" | "orderReceipt.header.print" | "orderReceipt.header.short";
type CheckKey = "orderReceipt.header.checkSunat";

/** The receipt is read again every 10 s while it waits for an answer (initial value, adjustable). */
export const defaultRefreshMs = 10000;
/** The header button: focus returns to it after the dialog closes or a receipt is issued. */
export const receiptButtonId = "order-receipt-button";

const isUnresolved = (card: ReceiptCardJson | null): boolean => card?.kind === "attempt"
  // «Sin confirmar» whose checks ended says so: nothing a new read can change that.
  && (card.receipt.status === "pending" || (card.receipt.status === "unconfirmed" && !card.receipt.checksStopped) || (card.receipt.status === "issued" && card.receipt.taxAuthority?.kind === "pending"));

/** The order's billing data as the issue dialog's buyer: a boleta takes a DNI, carné or passport; a factura takes a RUC. The other kind leaves the dialog empty. */
export function billingBuyerOf(billing: OrderBilling | null | undefined, type: ReceiptKind): ReceiptBuyerJson | null {
  if (!billing) return null;
  if (type === "business") return billing.documentType === "tax_id" ? { kind: "business", taxId: billing.number, legalName: billing.name, address: billing.address } : null;
  return billing.documentType === "tax_id" ? null : { kind: "person", document: { type: billing.documentType, number: billing.number }, name: billing.name };
}

export type OrderReceiptActionsProps = Readonly<{
  /** What the order-detail loader read; `null` when only the receipt could not be read. */
  card: ReceiptCardJson | null;
  api: ReceiptApi;
  orderCancelled: boolean;
  settingsHref: string;
  money: (amount: number) => string;
  /** Confirmed payments and the total of the order: below the total, issuing asks for confirmation first. */
  payments: Readonly<{ confirmed: number; total: number }>;
  /** «Entrega por definir»: issuing asks for confirmation first, because the receipt will carry no delivery. */
  deliveryUndefined: boolean;
  /** The order's billing data, prefilled in the matching receipt type. */
  billing: OrderBilling | null;
  /** The receipt changed (issued, checked or refreshed): the order view reads the order again, because its lock changed. */
  onChange?: (card: ReceiptCardJson) => void;
  refreshMs?: number;
}>;

export type OrderReceiptActions = Readonly<{
  /** The header button, or `null` when invoicing is not available to the company. */
  button: ReactNode;
  /** The items **Más acciones** adds for the receipt; empty when there are none. */
  menuItems: readonly ReactNode[];
  /** «Boleta B001-00012» for the line under the title, only for «Emitida» and «Sin confirmar». */
  number: string | null;
  /** The rejection of the last attempt and the failures of a check or a download, under the header. */
  notices: ReactNode;
  /** Dialogs and announcements: rendered once anywhere in the page. */
  overlays: ReactNode;
}>;

/** The boleta or factura of «Pedido #N» in the header: its button, its items in **Más acciones**, its number, its notices and the dialog that issues it. */
export function useOrderReceiptActions(props: OrderReceiptActionsProps): OrderReceiptActions {
  const { api, orderCancelled, settingsHref, money, payments, deliveryUndefined, billing, onChange, refreshMs = defaultRefreshMs } = props;
  const { t } = useTranslation();
  const [card, setCard] = useState<ReceiptCardJson | null>(props.card);
  const [seen, setSeen] = useState(props.card);
  const [dialog, setDialog] = useState<Issuing | null>(null);
  const [confirming, setConfirming] = useState<Issuing | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState<ReceiptFile | null>(null);
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const latest = useRef(card);
  const announced = useRef(0);
  // Answers are ordered by the moment their request started: one that started before an adopted one is dropped (a late poll never puts an older state back).
  const started = useRef(0);
  const adopted = useRef(0);

  // A new loader answer (the order view read the order again) replaces what is shown.
  if (props.card !== seen) { setSeen(props.card); setCard(props.card); }
  useEffect(() => { latest.current = card; });
  useEffect(() => { adopted.current = started.current; }, [props.card]);

  function announce(kind: Announcement["kind"], text: string) { announced.current += 1; setAnnouncement({ id: announced.current, kind, text }); }

  /** Takes a receipt read later than the one shown, announces what changed in it and tells the order view. */
  function adopt(next: ReceiptCardJson, order: number, silent = false) {
    if (order < adopted.current) return;
    adopted.current = order;
    const before = latest.current;
    setCard(next);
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
    if (read.success) adopt(read.data, order, silent);
  }

  // The refresh runs while the tab is visible and once more when it is shown again; hidden tabs never poll.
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
    // An unconfirmed receipt has no PDF until the provider confirms it (download-receipt-file answers not_issued): the seller is not told about a failure.
    if (!answer.success && receipt.status !== "unconfirmed") setDownloadFailed(file);
  }

  const focusButton = () => setTimeout(() => document.getElementById(receiptButtonId)?.focus(), 0);
  const closeConfirm = () => { setConfirming(null); focusButton(); };
  const closeDialog = () => { setDialog(null); focusButton(); };
  // Issuing prints what the receipt has at once; the button prints it again later.
  const issued = (next: ReceiptCardJson) => {
    setDialog(null); adopt(next, ++started.current); focusButton();
    if (next.kind === "attempt" && (next.receipt.status === "issued" || next.receipt.status === "unconfirmed")) void download(next.receipt, "pdf");
  };
  const alreadyLive = () => { setDialog(null); announce("alert", t("orderReceipt.announce.live")); void refresh(true); focusButton(); };

  const reasons = [
    ...(payments.confirmed < payments.total ? [t("orderReceipt.confirm.unpaid", { paid: money(payments.confirmed), total: money(payments.total) })] : []),
    ...(deliveryUndefined ? [t("orderReceipt.confirm.noDelivery")] : []),
    ...(orderCancelled ? [t("orderReceipt.confirm.cancelled")] : []),
  ];
  const startIssue = (issuing: Issuing) => { if (reasons.length > 0) setConfirming(issuing); else setDialog(issuing); };

  const overlays = <>
    <div aria-live="polite" aria-atomic="true" className="sr-only">{announcement?.kind === "polite" ? announcement.text : ""}</div>
    <div aria-live="assertive" aria-atomic="true" className="sr-only">{announcement?.kind === "alert" ? announcement.text : ""}</div>
    {confirming && <Dialog open onOpenChange={(open) => { if (!open) closeConfirm(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{t("orderReceipt.confirm.title")}</DialogTitle>
          <DialogDescription asChild><div className="grid gap-2">{reasons.map((reason) => <p key={reason}>{reason}</p>)}</div></DialogDescription></DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={closeConfirm}>{t("orderReceipt.confirm.back")}</Button>
          <Button type="button" onClick={() => { setDialog(confirming); setConfirming(null); }}>{t("orderReceipt.confirm.confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
    {dialog && <IssueReceiptDialog api={api} initialType={dialog.type} initialBuyer={dialog.buyer} settingsHref={settingsHref} money={money}
      onCancel={closeDialog} onIssued={issued} onAlreadyLive={alreadyLive} />}
  </>;

  const failures = <>
    {downloadFailed && <Alert variant="destructive"><AlertDescription role="alert">{t("orderReceipt.downloadFailed", { file: downloadFailed.toUpperCase() })}</AlertDescription></Alert>}
    {checkFailed && <Alert variant="destructive"><AlertDescription role="alert">{t("orderReceipt.checkFailed")}</AlertDescription></Alert>}
  </>;

  if (card?.kind === "unavailable") return { button: null, menuItems: [], number: null, notices: null, overlays: null };

  const label = (long: ButtonKey, short: ButtonKey) => <><span className="max-sm:hidden">{t(long)}</span><span className="sm:hidden">{t(short)}</span></>;
  const menuButton = (text: ReactNode, items: ReactNode) => <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button id={receiptButtonId} type="button" variant="outline"><FileText data-icon="inline-start" aria-hidden="true" />{text}<ChevronDown data-icon="inline-end" aria-hidden="true" /></Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent>{items}</DropdownMenuContent>
  </DropdownMenu>;
  const issueLabel = label("orderReceipt.header.issue", "orderReceipt.header.short");

  if (card === null) return { number: null, menuItems: [], notices: failures, overlays,
    button: menuButton(issueLabel, <>
      <DropdownMenuLabel>{t("orderReceipt.loadError")}</DropdownMenuLabel>
      <DropdownMenuItem onSelect={() => void refresh()}>{t("orderReceipt.retry")}</DropdownMenuItem>
    </>) };

  if (card.kind === "no_profile") return { number: null, menuItems: [], notices: failures, overlays,
    button: menuButton(issueLabel, <>
      <DropdownMenuLabel>{t("orderReceipt.header.noProfile")}</DropdownMenuLabel>
      <DropdownMenuItem asChild><a href={settingsHref}>{t("orderReceipt.configure")}</a></DropdownMenuItem>
    </>) };

  const previous = card.kind === "attempt" && card.receipt.status === "rejected" ? card.receipt : null;
  const issueMenu = () => {
    const blocked = card.blocking === "nothing_to_invoice";
    // A new attempt after a rejection reopens the dialog on the previous type with its buyer; otherwise the order's billing data fills the matching type.
    const buyerFor = (type: ReceiptKind) => previous?.receiptKind === type ? previous.buyer : billingBuyerOf(billing, type);
    return menuButton(issueLabel, <>
      {blocked && <DropdownMenuLabel>{t("orderReceipt.nothingToInvoice")}</DropdownMenuLabel>}
      {(["consumer", "business"] as const).map((type) => <DropdownMenuItem key={type} disabled={blocked}
        onSelect={() => startIssue({ type, buyer: buyerFor(type) })}>{t(`orderReceipt.typeTitle.${type}`)}</DropdownMenuItem>)}
    </>);
  };

  if (card.kind === "none") return { button: issueMenu(), menuItems: [], number: null, notices: failures, overlays };

  const { receipt } = card;
  const typeTitle = t(`orderReceipt.typeTitle.${receipt.receiptKind}`);
  const number = t("orderReceipt.heading", { type: typeTitle, number: receiptNumberOf(receipt) });
  const checkItem = (key: CheckKey) => <DropdownMenuItem key={key} disabled={checking} onSelect={() => void check(receipt)}>{t(checking ? "orderReceipt.checking" : key)}</DropdownMenuItem>;

  if (receipt.status === "rejected") {
    const params = { type: t(`orderReceipt.type.${receipt.receiptKind}`), number: receiptNumberOf(receipt) };
    const rejection = receipt.rejection && <Alert variant="warning"><AlertDescription className="grid gap-1">
      <p>{t(`orderReceipt.rejection.${receipt.rejection.reason}`, params)}</p>
      {receipt.rejection.providerMessage && <p className="text-muted-foreground">{t("orderReceipt.detail", { message: receipt.rejection.providerMessage })}</p>}
      {receipt.rejection.reason === "duplicate_number" && <TextLink asChild><a href={settingsHref} target="_blank" rel="noopener noreferrer" className="w-fit">{t("orderReceipt.configure")}</a></TextLink>}
    </AlertDescription></Alert>;
    return { button: issueMenu(), menuItems: [], number: null, notices: <>{rejection}{failures}</>, overlays };
  }

  if (receipt.status === "pending") return { menuItems: [], number: null, notices: failures, overlays,
    button: <Button id={receiptButtonId} type="button" variant="outline" disabled><FileText data-icon="inline-start" aria-hidden="true" />{t("orderReceipt.dialog.issuing")}</Button> };

  const printButton = <Button id={receiptButtonId} type="button" variant="outline" onClick={() => void download(receipt, "pdf")}>
    <Printer data-icon="inline-start" aria-hidden="true" />{label("orderReceipt.header.print", "orderReceipt.header.short")}</Button>;

  // A receipt still being confirmed with Factpro looks and prints like an issued one: the seller never waits on it.
  if (receipt.status === "unconfirmed") return { number, notices: failures, overlays, menuItems: [], button: printButton };

  const tax = receipt.taxAuthority?.kind;
  return {
    number: tax === "voided" ? t("orderReceipt.header.voidedNumber", { number }) : number,
    notices: failures, overlays,
    menuItems: [
      <DropdownMenuItem key="xml" onSelect={() => void download(receipt, "xml")}>{t("orderReceipt.downloadXml")}</DropdownMenuItem>,
      ...(tax === "pending" || tax === "stopped" ? [checkItem("orderReceipt.header.checkSunat")] : []),
    ],
    button: printButton,
  };
}
