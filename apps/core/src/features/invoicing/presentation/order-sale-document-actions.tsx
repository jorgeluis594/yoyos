import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, FileText, Printer } from "lucide-react";
import type { OrderBilling } from "@shared/orders-billing";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@core/app/components/ui/dropdown-menu";
import { IssueSaleDocumentDialog } from "@core/src/features/invoicing/presentation/issue-sale-document-dialog";
import { IssueSalesNoteDialog } from "@core/src/features/invoicing/presentation/issue-sales-note-dialog";
import { documentNumberOf } from "@core/src/features/invoicing/presentation/tax-submission-lock-label";
import type { TaxBuyerJson, SaleDocumentCardJson } from "@core/src/features/invoicing/presentation/sale-document-card-json";
import type { SaleDocumentApi, SaleDocumentFile, SalesNoteApi } from "@core/src/features/invoicing/presentation/sale-document-client";
import type { SalesNoteRowJson } from "@core/src/features/invoicing/presentation/schemas";

type Attempt = Extract<SaleDocumentCardJson, { kind: "tax_document" }>["taxDocument"];
type TaxDocumentKind = "consumer" | "business";
type Announcement = Readonly<{ id: number; kind: "polite" | "alert"; text: string }>;
type Issuing = Readonly<{ type: TaxDocumentKind; buyer: TaxBuyerJson | null }> | Readonly<{ type: "sales_note" }>;
type ButtonKey = "saleDocument.header.issue" | "saleDocument.header.print" | "saleDocument.header.short" | "saleDocument.header.printSalesNote";
type CheckKey = "saleDocument.header.checkSunat" | "saleDocument.header.checkNow";

/** The tax document is read again every 10 s while it waits for an answer (initial value, adjustable). */
export const defaultRefreshMs = 10000;
/** The header button: focus returns to it after the dialog closes or a tax document is issued. */
export const saleDocumentButtonId = "order-sale-document-button";

const isUnresolved = (card: SaleDocumentCardJson | null): boolean => card?.kind === "tax_document"
  && (card.taxDocument.status === "queued" || card.taxDocument.status === "unconfirmed" || (card.taxDocument.status === "issued" && card.taxDocument.taxAuthority?.kind === "pending"));

/** The order's billing data as the issue dialog's buyer: a boleta takes a DNI, carné or passport; a factura takes a RUC. The other kind leaves the dialog empty. */
export function billingBuyerOf(billing: OrderBilling | null | undefined, type: TaxDocumentKind): TaxBuyerJson | null {
  if (!billing) return null;
  if (type === "business") return billing.documentType === "tax_id" ? { kind: "business", taxId: billing.number, legalName: billing.name, address: billing.address } : null;
  return billing.documentType === "tax_id" ? null : { kind: "person", document: { type: billing.documentType, number: billing.number }, name: billing.name };
}

export type OrderSaleDocumentActionsProps = Readonly<{
  /** What the order-detail loader read; `null` when only the tax document could not be read. */
  card: SaleDocumentCardJson | null;
  api: SaleDocumentApi;
  salesNoteApi: SalesNoteApi;
  /** The order customer's name: «Cliente» of the nota de venta dialog starts with it. */
  customerName: string;
  orderCancelled: boolean;
  /** `null` for a person who cannot configure invoicing. */
  settingsHref: string | null;
  money: (amount: number) => string;
  /** Confirmed payments and the total of the order: below the total, issuing asks for confirmation first. */
  payments: Readonly<{ confirmed: number; total: number }>;
  /** «Entrega por definir»: issuing asks for confirmation first, because the tax document will carry no delivery. */
  deliveryUndefined: boolean;
  /** The order's billing data, prefilled in the matching tax document type. */
  billing: OrderBilling | null;
  /** The tax document changed (issued, checked or refreshed): the order view reads the order again, because its lock changed. */
  onChange?: (card: SaleDocumentCardJson) => void;
  refreshMs?: number;
}>;

export type OrderSaleDocumentActions = Readonly<{
  /** The header button, or `null` when invoicing is not available to the company. */
  button: ReactNode;
  /** The items **Más acciones** adds for the tax document; empty when there are none. */
  menuItems: readonly ReactNode[];
  /** «Boleta B001-124 · enviando a SUNAT» for the line under the title: the number with the state when it is not plain «Emitida». */
  number: string | null;
  /** The failures of a check or a download, under the header. A rejected or overdue tax document shows no notice: it is in the logs. */
  notices: ReactNode;
  /** Dialogs and announcements: rendered once anywhere in the page. */
  overlays: ReactNode;
}>;

/** The sale documents of «Pedido #N» in the header: the button, the items in **Más acciones**, the info line, the notices and the dialogs that issue them. */
export function useOrderSaleDocumentActions(props: OrderSaleDocumentActionsProps): OrderSaleDocumentActions {
  const { api, salesNoteApi, customerName, orderCancelled, settingsHref, money, payments, deliveryUndefined, billing, onChange, refreshMs = defaultRefreshMs } = props;
  const { t } = useTranslation();
  const [card, setCard] = useState<SaleDocumentCardJson | null>(props.card);
  const [seen, setSeen] = useState(props.card);
  const [dialog, setDialog] = useState<Issuing | null>(null);
  const [confirming, setConfirming] = useState<Issuing | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState<SaleDocumentFile | null>(null);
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

  /** Takes a tax document read later than the one shown, announces what changed in it and tells the order view. */
  function adopt(next: SaleDocumentCardJson, order: number, silent = false) {
    if (order < adopted.current) return;
    adopted.current = order;
    const before = latest.current;
    setCard(next);
    if (!silent) announceChange(before, next);
    if (JSON.stringify(before) !== JSON.stringify(next)) onChange?.(next);
  }

  function announceChange(before: SaleDocumentCardJson | null, next: SaleDocumentCardJson) {
    if (next.kind !== "tax_document") return;
    const was = before?.kind === "tax_document" && before.taxDocument.id === next.taxDocument.id ? before.taxDocument : null;
    const { taxDocument } = next;
    const params = { type: t(`saleDocument.type.${taxDocument.kind}`), number: documentNumberOf(taxDocument) };
    if (taxDocument.status === "issued" && was?.status !== "issued") announce("polite", t("saleDocument.announce.issued", { type: t(`saleDocument.typeTitle.${taxDocument.kind}`), number: params.number }));
    else if (taxDocument.status === "issued" && taxDocument.taxAuthority?.kind === "accepted" && was?.taxAuthority?.kind !== "accepted" && was !== null) announce("polite", t("saleDocument.announce.accepted", params));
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

  async function check(taxDocument: Attempt) {
    setChecking(true); setCheckFailed(false);
    const order = ++started.current;
    const answer = await api.check(taxDocument.id);
    setChecking(false);
    if (answer.success) { adopt(answer.data, order); return; }
    if (answer.error.code === "NOTHING_TO_CHECK") { void refresh(); return; }
    setCheckFailed(true);
  }

  async function downloadDocument(document: Readonly<{ id: string; series: string; number: number }>, file: SaleDocumentFile) {
    setDownloadFailed(null);
    const answer = await api.download(document.id, file, `${documentNumberOf(document)}.${file}`);
    if (!answer.success) setDownloadFailed(file);
  }
  const download = (taxDocument: Attempt, file: SaleDocumentFile) => downloadDocument(taxDocument, file);

  // Focus goes to the button after the render that replaces it (issuing swaps «Emitir comprobante» for «Imprimir comprobante»), not before.
  const refocus = useRef(false);
  useEffect(() => { if (refocus.current && !dialog && !confirming) { refocus.current = false; document.getElementById(saleDocumentButtonId)?.focus(); } });
  const focusButton = () => { refocus.current = true; };
  const closeConfirm = () => { setConfirming(null); focusButton(); };
  const closeDialog = () => { setDialog(null); focusButton(); };
  // Issuing prints Yoyos's own PDF at once, whatever the provider does; the button prints it again later.
  const issued = (next: SaleDocumentCardJson) => {
    setDialog(null); adopt(next, ++started.current, true); focusButton();
    if (next.kind !== "tax_document") return;
    const { taxDocument } = next;
    if (taxDocument.status === "queued" || taxDocument.status === "unconfirmed") announce("polite", t("saleDocument.announce.created", { type: t(`saleDocument.typeTitle.${taxDocument.kind}`), number: documentNumberOf(taxDocument) }));
    else announceChange(null, next);
    void download(taxDocument, "pdf");
  };
  // The nota de venta joins the card as it is: the order view reads the order again through `onChange`, and its PDF prints at once.
  const salesNoteIssued = (note: SalesNoteRowJson) => {
    setDialog(null);
    const current = latest.current;
    if (current && current.kind !== "unavailable") adopt({ ...current, salesNote: note }, ++started.current, true);
    announce("polite", t("saleDocument.announce.salesNoteCreated", { number: documentNumberOf(note) }));
    focusButton();
    void downloadDocument(note, "pdf");
  };
  const hasSalesNote = () => { setDialog(null); announce("alert", t("saleDocument.announce.hasSalesNote")); void refresh(true); focusButton(); };
  const orderCancelledNow = () => { setDialog(null); announce("alert", t("saleDocument.orderCancelled")); void refresh(true); focusButton(); };
  const hasTaxDocument = () => { setDialog(null); announce("alert", t("saleDocument.announce.live")); void refresh(true); focusButton(); };

  const reasonsFor = (issuing: Issuing | null) => [
    ...(payments.confirmed < payments.total ? [t(issuing?.type === "sales_note" ? "saleDocument.confirm.unpaidSalesNote" : "saleDocument.confirm.unpaid", { paid: money(payments.confirmed), total: money(payments.total) })] : []),
    ...(deliveryUndefined ? [t("saleDocument.confirm.noDelivery")] : []),
  ];
  const reasons = reasonsFor(confirming);
  const startIssue = (issuing: Issuing) => { if (reasonsFor(issuing).length > 0) setConfirming(issuing); else setDialog(issuing); };

  const overlays = <>
    <div aria-live="polite" aria-atomic="true" className="sr-only">{announcement?.kind === "polite" ? announcement.text : ""}</div>
    <div aria-live="assertive" aria-atomic="true" className="sr-only">{announcement?.kind === "alert" ? announcement.text : ""}</div>
    {confirming && <Dialog open onOpenChange={(open) => { if (!open) closeConfirm(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{t("saleDocument.confirm.title")}</DialogTitle>
          <DialogDescription asChild><div className="grid gap-2">{reasons.map((reason) => <p key={reason}>{reason}</p>)}</div></DialogDescription></DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={closeConfirm}>{t("saleDocument.confirm.back")}</Button>
          <Button type="button" onClick={() => { setDialog(confirming); setConfirming(null); }}>{t("saleDocument.confirm.confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
    {dialog && dialog.type !== "sales_note" && <IssueSaleDocumentDialog api={api} type={dialog.type} initialBuyer={dialog.buyer} settingsHref={settingsHref} money={money}
      onCancel={closeDialog} onIssued={issued} onHasTaxDocument={hasTaxDocument} onOrderCancelled={orderCancelledNow} />}
    {dialog?.type === "sales_note" && <IssueSalesNoteDialog api={salesNoteApi} readCard={api.read} initialCustomerName={customerName} money={money}
      onCancel={closeDialog} onIssued={salesNoteIssued} onHasSalesNote={hasSalesNote} onHasTaxDocument={hasTaxDocument} onOrderCancelled={orderCancelledNow} />}
  </>;

  const failures = <>
    {downloadFailed && <Alert variant="destructive"><AlertDescription role="alert">{t("saleDocument.downloadFailed", { file: downloadFailed.toUpperCase() })}</AlertDescription></Alert>}
    {checkFailed && <Alert variant="destructive"><AlertDescription role="alert">{t("saleDocument.checkFailed")}</AlertDescription></Alert>}
  </>;

  if (card?.kind === "unavailable") return { button: null, menuItems: [], number: null, notices: null, overlays: null };

  const label = (long: ButtonKey, short: ButtonKey) => <><span className="max-sm:hidden">{t(long)}</span><span className="sm:hidden">{t(short)}</span></>;
  const menuButton = (text: ReactNode, items: ReactNode) => <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button id={saleDocumentButtonId} type="button" variant="outline"><FileText data-icon="inline-start" aria-hidden="true" />{text}<ChevronDown data-icon="inline-end" aria-hidden="true" /></Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent>{items}</DropdownMenuContent>
  </DropdownMenu>;
  const issueLabel = label("saleDocument.header.issue", "saleDocument.header.short");

  if (card === null) return { number: null, menuItems: [], notices: failures, overlays,
    button: menuButton(issueLabel, <>
      <DropdownMenuLabel>{t("saleDocument.loadError")}</DropdownMenuLabel>
      <DropdownMenuItem onSelect={() => void refresh()}>{t("saleDocument.retry")}</DropdownMenuItem>
    </>) };

  const salesNote = card.salesNote;
  const salesNoteNumber = salesNote ? t("saleDocument.header.salesNote", { number: documentNumberOf(salesNote) }) : null;
  const printSalesNote = salesNote ? () => void downloadDocument(salesNote, "pdf") : null;
  // The info line: the tax document first, the nota de venta after it. A non-breaking space keeps the separator from starting a wrapped line.
  const joined = (taxNumber: string | null) => [taxNumber, salesNoteNumber].filter((part): part is string => part !== null).join("\u00a0· ") || null;

  if (card.kind === "open") {
    const cancelled = card.blocking === "cancelled" || orderCancelled;
    const blocked = card.blocking === "nothing_to_invoice" || cancelled;
    // A cancelled order gets no new document: with a nota de venta the button just prints it.
    if (cancelled && salesNote) return { number: joined(null), menuItems: [], notices: failures, overlays,
      button: <Button id={saleDocumentButtonId} type="button" variant="outline" onClick={printSalesNote!}>
        <Printer data-icon="inline-start" aria-hidden="true" />{label("saleDocument.header.printSalesNote", "saleDocument.header.short")}</Button> };
    return { number: joined(null), menuItems: [], notices: failures, overlays, button: menuButton(issueLabel, <>
      {blocked && <DropdownMenuLabel>{t(cancelled ? "saleDocument.orderCancelled" : "saleDocument.nothingToInvoice")}</DropdownMenuLabel>}
      {!blocked && !card.profileComplete && <DropdownMenuLabel>{t("saleDocument.header.noProfile")}</DropdownMenuLabel>}
      {!blocked && !card.profileComplete && (settingsHref === null ? <DropdownMenuLabel>{t("sectionRefused.askAdministrator")}</DropdownMenuLabel>
        : <DropdownMenuItem asChild><a href={settingsHref}>{t("saleDocument.configure")}</a></DropdownMenuItem>)}
      {(blocked || card.profileComplete) && (["consumer", "business"] as const).map((type) => <DropdownMenuItem key={type} disabled={blocked}
        onSelect={() => startIssue({ type, buyer: billingBuyerOf(billing, type) })}>{t(`saleDocument.typeTitle.${type}`)}</DropdownMenuItem>)}
      {salesNote
        ? <DropdownMenuItem onSelect={printSalesNote!}>{t("saleDocument.header.printSalesNote")}</DropdownMenuItem>
        : <DropdownMenuItem disabled={blocked} onSelect={() => startIssue({ type: "sales_note" })}>{t("saleDocument.typeTitle.sales_note")}</DropdownMenuItem>}
    </>) };
  }

  const { taxDocument } = card;
  const typeTitle = t(`saleDocument.typeTitle.${taxDocument.kind}`);
  const number = t("saleDocument.heading", { type: typeTitle, number: documentNumberOf(taxDocument) });
  const checkItem = (key: CheckKey) => <DropdownMenuItem key={key} disabled={checking} onSelect={() => void check(taxDocument)}>{t(checking ? "saleDocument.checking" : key)}</DropdownMenuItem>;
  const noteItems = printSalesNote ? [<DropdownMenuItem key="print-sales-note" onSelect={printSalesNote}>{t("saleDocument.header.printSalesNote")}</DropdownMenuItem>] : [];

  const printButton = <Button id={saleDocumentButtonId} type="button" variant="outline" onClick={() => void download(taxDocument, "pdf")}>
    <Printer data-icon="inline-start" aria-hidden="true" />{label("saleDocument.header.print", "saleDocument.header.short")}</Button>;

  // An order has one tax document: after a rejection nothing is issued again from here, and the document still prints as the record. No notice: the failure is in the logs.
  if (taxDocument.status === "rejected") return { button: printButton, menuItems: noteItems, number: joined(t("saleDocument.header.rejected", { number })), notices: failures, overlays };

  // A tax document still waiting for the provider (queued or unconfirmed) looks and prints like an issued one: the seller never waits on it.
  if (taxDocument.status === "queued" || taxDocument.status === "unconfirmed") {
    return { number: joined(t(taxDocument.status === "queued" ? "saleDocument.header.sending" : "saleDocument.header.unconfirmed", { number })), notices: failures, overlays,
      menuItems: [...taxDocument.status === "unconfirmed" ? [checkItem("saleDocument.header.checkNow")] : [], ...noteItems], button: printButton };
  }

  const tax = taxDocument.taxAuthority?.kind;
  return {
    number: joined(tax === "voided" ? t("saleDocument.header.voidedNumber", { number }) : number),
    notices: failures, overlays,
    menuItems: [
      <DropdownMenuItem key="xml" onSelect={() => void download(taxDocument, "xml")}>{t("saleDocument.downloadXml")}</DropdownMenuItem>,
      ...(tax === "pending" || tax === "stopped" ? [checkItem("saleDocument.header.checkSunat")] : []),
      ...noteItems,
    ],
    button: printButton,
  };
}
