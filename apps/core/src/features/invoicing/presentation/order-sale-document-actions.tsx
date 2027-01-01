import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, FileText, Printer } from "lucide-react";
import type { OrderBilling } from "@shared/orders-billing";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@core/app/components/ui/dropdown-menu";
import type { OrderTaxDocumentJson } from "@shared/contracts/order-tax-document";
import { billingBuyerOf } from "@core/src/features/invoicing/domain/billing-buyer";
import { IssueSaleDocumentDialog } from "@core/src/features/invoicing/presentation/issue-sale-document-dialog";
import { IssueSalesNoteDialog } from "@core/src/features/invoicing/presentation/issue-sales-note-dialog";
import { useOrderDocumentLine } from "@core/src/features/invoicing/presentation/order-document-line";
import { documentNumberOf } from "@core/src/features/invoicing/presentation/tax-submission-lock-label";
import type { TaxBuyerJson, SaleDocumentCardJson } from "@core/src/features/invoicing/presentation/sale-document-card-json";
import { checkSaleDocumentMutation, saleDocumentCardRead, saleDocumentFileMutation, saleDocumentRefusal, type SaleDocumentFile } from "@core/src/features/invoicing/presentation/sale-document-client";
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

export type OrderSaleDocumentActionsProps = Readonly<{
  /** What the order-detail loader read; `null` when only the tax document could not be read. */
  card: SaleDocumentCardJson | null;
  orderId: string;
  /** The order's sale documents and nota de venta routes. */
  saleDocumentsPath: string;
  salesNotePath: string;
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
  /** What Yoyos did by itself about the document, when the person can see documents. */
  taxDocument?: OrderTaxDocumentJson | null;
}>;

export type OrderSaleDocumentActions = Readonly<{
  /** The header button, or `null` when invoicing is not available to the company. */
  button: ReactNode;
  /** The items **Más acciones** adds for the tax document; empty when there are none. */
  menuItems: readonly ReactNode[];
  /** «Boleta B001-124 · enviando a SUNAT» for the line under the title: the number with the state when it is not plain «Emitida». */
  number: string | null;
  /** **Enviar boleta**, next to the number; `null` when there is nothing to send. */
  send: ReactNode;
  /** The failures of a check or a download, under the header. A rejected or overdue tax document shows no notice: it is in the logs. */
  notices: ReactNode;
  /** Dialogs and announcements: rendered once anywhere in the page. */
  overlays: ReactNode;
}>;

/** The sale documents of «Pedido #N» in the header: the button, the items in **Más acciones**, the info line, the notices and the dialogs that issue them. */
export function useOrderSaleDocumentActions(props: OrderSaleDocumentActionsProps): OrderSaleDocumentActions {
  const { orderId, saleDocumentsPath, salesNotePath, customerName, orderCancelled, settingsHref, money, payments, deliveryUndefined, billing, onChange, refreshMs = defaultRefreshMs, taxDocument: automatic = null } = props;
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<Issuing | null>(null);
  const [confirming, setConfirming] = useState<Issuing | null>(null);
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const [downloadFailed, setDownloadFailed] = useState<SaleDocumentFile | null>(null);
  const announced = useRef(0);
  /** The next read says nothing about what changed: an alert already says why it was asked. */
  const quiet = useRef(false);

  function announce(kind: Announcement["kind"], text: string) { announced.current += 1; setAnnouncement({ id: announced.current, kind, text }); }

  function announceChange(before: SaleDocumentCardJson | null, next: SaleDocumentCardJson) {
    if (next.kind !== "tax_document") return;
    const was = before?.kind === "tax_document" && before.taxDocument.id === next.taxDocument.id ? before.taxDocument : null;
    const { taxDocument } = next;
    const params = { type: t(`saleDocument.type.${taxDocument.kind}`), number: documentNumberOf(taxDocument) };
    if (taxDocument.status === "issued" && was?.status !== "issued") announce("polite", t("saleDocument.announce.issued", { type: t(`saleDocument.typeTitle.${taxDocument.kind}`), number: params.number }));
    else if (taxDocument.status === "issued" && taxDocument.taxAuthority?.kind === "accepted" && was?.taxAuthority?.kind !== "accepted" && was !== null) announce("polite", t("saleDocument.announce.accepted", params));
  }

  const queryClient = useQueryClient();
  const queryKey = ["orders", orderId, "sale-documents"];
  const check = useMutation(checkSaleDocumentMutation(saleDocumentsPath));
  const { queryFn } = saleDocumentCardRead(saleDocumentsPath);
  // Opening the order asks nothing. A tax document that waits for an answer is read while the tab is visible, and when it is shown again.
  const polled = (read: Readonly<{ state: Readonly<{ data?: SaleDocumentCardJson | null }> }>) => !check.isPending && isUnresolved(read.state.data ?? null);
  const { data: card = null, refetch } = useQuery({ queryKey, initialData: props.card, refetchOnMount: false,
    refetchInterval: (read) => polled(read) && refreshMs, refetchOnWindowFocus: polled,
    queryFn: async (context): Promise<SaleDocumentCardJson | null> => {
      const silent = quiet.current;
      quiet.current = false;
      const next = await queryFn(context);
      adopted(next, silent);
      return next;
    } });

  /** Announces what changed in a card that was asked for and tells the order view. */
  function adopted(next: SaleDocumentCardJson, silent = false) {
    const before = queryClient.getQueryData<SaleDocumentCardJson | null>(queryKey) ?? null;
    if (!silent) announceChange(before, next);
    if (JSON.stringify(before) !== JSON.stringify(next)) onChange?.(next);
  }

  /** What is newer than any read in flight: a read that started before never puts an older state back. */
  const show = (next: SaleDocumentCardJson | null) => queryClient.cancelQueries({ queryKey, exact: true }).then(() => queryClient.setQueryData(queryKey, next));
  // A new loader answer (the order view read the order again) replaces what is shown, also when it could not read the card.
  useEffect(() => { void show(props.card); }, [props.card]); // eslint-disable-line react-hooks/exhaustive-deps

  function take(next: SaleDocumentCardJson, silent = false) {
    adopted(next, silent);
    void show(next);
  }
  const refresh = (silent = false) => { quiet.current = silent; void refetch(); };
  // The card of a document Yoyos has just issued. The order view is not told: that would load the whole order again.
  const readDocument = async (signal: AbortSignal) => { await show(await queryFn({ signal })); };
  const documentLine = useOrderDocumentLine({ taxDocument: automatic, orderId, hasDocument: card?.kind === "tax_document", readDocument });

  const checkDocument = (taxDocument: Attempt) => check.mutate(taxDocument.id, { onSuccess: (next) => take(next),
    onError: (error) => { if (saleDocumentRefusal(error).code === "NOTHING_TO_CHECK") refresh(); } });
  const checkFailed = check.isError && saleDocumentRefusal(check.error).code !== "NOTHING_TO_CHECK";

  // Said from the hook's options, which hear every download: the callbacks of `mutate` hear only the last one.
  const file = useMutation({ ...saleDocumentFileMutation(saleDocumentsPath), onError: (_error, asked) => setDownloadFailed(asked.file) });
  const downloadDocument = (document: Readonly<{ id: string; series: string; number: number }>, kind: SaleDocumentFile) => {
    setDownloadFailed(null);
    file.mutate({ id: document.id, file: kind, filename: `${documentNumberOf(document)}.${kind}` });
  };
  const download = (taxDocument: Attempt, kind: SaleDocumentFile) => downloadDocument(taxDocument, kind);

  // Focus goes to the button after the render that replaces it (issuing swaps «Emitir comprobante» for «Imprimir comprobante»), not before.
  // A new card reaches the screen a tick after the dialog closes: `replaced` is the one to wait out.
  const refocus = useRef<Readonly<{ replaced?: SaleDocumentCardJson | null }> | null>(null);
  useEffect(() => { if (refocus.current && !dialog && !confirming && refocus.current.replaced !== card) { refocus.current = null; document.getElementById(saleDocumentButtonId)?.focus(); } });
  const focusButton = (replaced?: SaleDocumentCardJson | null) => { refocus.current = { replaced }; };
  const closeConfirm = () => { setConfirming(null); focusButton(); };
  const closeDialog = () => { setDialog(null); focusButton(); };
  // Issuing prints Yoyos's own PDF at once, whatever the provider does; the button prints it again later.
  const issued = (next: SaleDocumentCardJson) => {
    // A card the page already brought replaces nothing on screen, so there is no render to wait out.
    const before = queryClient.getQueryData<SaleDocumentCardJson | null>(queryKey);
    setDialog(null); take(next); focusButton(JSON.stringify(before) === JSON.stringify(next) ? undefined : before);
    if (next.kind !== "tax_document") return;
    const { taxDocument } = next;
    if (taxDocument.status === "queued" || taxDocument.status === "unconfirmed") announce("polite", t("saleDocument.announce.created", { type: t(`saleDocument.typeTitle.${taxDocument.kind}`), number: documentNumberOf(taxDocument) }));
    download(taxDocument, "pdf");
  };
  // The nota de venta joins the card as it is: the order view reads the order again through `onChange`, and its PDF prints at once.
  const salesNoteIssued = (note: SalesNoteRowJson) => {
    setDialog(null);
    // The card as it is now: the page may have brought a newer one while the note was being issued.
    const current = queryClient.getQueryData<SaleDocumentCardJson | null>(queryKey) ?? null;
    const joins = current !== null && current.kind !== "unavailable";
    if (joins) take({ ...current, salesNote: note }, true);
    announce("polite", t("saleDocument.announce.salesNoteCreated", { number: documentNumberOf(note) }));
    focusButton(joins && current.salesNote?.id !== note.id ? current : undefined);
    downloadDocument(note, "pdf");
  };
  const hasSalesNote = () => { setDialog(null); announce("alert", t("saleDocument.announce.hasSalesNote")); refresh(true); focusButton(); };
  const orderCancelledNow = () => { setDialog(null); announce("alert", t("saleDocument.orderCancelled")); refresh(true); focusButton(); };
  const hasTaxDocument = () => { setDialog(null); announce("alert", t("saleDocument.announce.live")); refresh(true); focusButton(); };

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
    {dialog && dialog.type !== "sales_note" && <IssueSaleDocumentDialog path={saleDocumentsPath} type={dialog.type} initialBuyer={dialog.buyer} settingsHref={settingsHref} money={money}
      onCancel={closeDialog} onIssued={issued} onHasTaxDocument={hasTaxDocument} onOrderCancelled={orderCancelledNow} />}
    {dialog?.type === "sales_note" && <IssueSalesNoteDialog path={salesNotePath} cardPath={saleDocumentsPath} initialCustomerName={customerName} money={money}
      onCancel={closeDialog} onIssued={salesNoteIssued} onHasSalesNote={hasSalesNote} onHasTaxDocument={hasTaxDocument} onOrderCancelled={orderCancelledNow} />}
  </>;

  const failures = <>
    {documentLine.line}
    {downloadFailed && <Alert variant="destructive"><AlertDescription role="alert">{t("saleDocument.downloadFailed", { file: downloadFailed.toUpperCase() })}</AlertDescription></Alert>}
    {checkFailed && <Alert variant="destructive"><AlertDescription role="alert">{t("saleDocument.checkFailed")}</AlertDescription></Alert>}
  </>;

  if (card?.kind === "unavailable") return { button: null, menuItems: [], number: null, send: null, notices: null, overlays: null };

  const label = (long: ButtonKey, short: ButtonKey) => <><span className="max-sm:hidden">{t(long)}</span><span className="sm:hidden">{t(short)}</span></>;
  const menuButton = (text: ReactNode, items: ReactNode) => <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button id={saleDocumentButtonId} type="button" variant="outline"><FileText data-icon="inline-start" aria-hidden="true" />{text}<ChevronDown data-icon="inline-end" aria-hidden="true" /></Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent>{items}</DropdownMenuContent>
  </DropdownMenu>;
  const issueLabel = label("saleDocument.header.issue", "saleDocument.header.short");

  if (card === null) return { send: documentLine.send, number: null, menuItems: [], notices: failures, overlays,
    button: menuButton(issueLabel, <>
      <DropdownMenuLabel>{t("saleDocument.loadError")}</DropdownMenuLabel>
      <DropdownMenuItem onSelect={() => refresh()}>{t("saleDocument.retry")}</DropdownMenuItem>
    </>) };

  const salesNote = card.salesNote;
  const salesNoteNumber = salesNote ? t("saleDocument.header.salesNote", { number: documentNumberOf(salesNote) }) : null;
  const printSalesNote = salesNote ? () => downloadDocument(salesNote, "pdf") : null;
  // The info line: the tax document first, the nota de venta after it. A non-breaking space keeps the separator from starting a wrapped line.
  const joined = (taxNumber: string | null) => [taxNumber, salesNoteNumber].filter((part): part is string => part !== null).join("\u00a0· ") || null;

  if (card.kind === "open") {
    const cancelled = card.blocking === "cancelled" || orderCancelled;
    const blocked = card.blocking === "nothing_to_invoice" || cancelled;
    // A cancelled order gets no new document: with a nota de venta the button just prints it.
    if (cancelled && salesNote) return { send: null, number: joined(null), menuItems: [], notices: failures, overlays,
      button: <Button id={saleDocumentButtonId} type="button" variant="outline" onClick={printSalesNote!}>
        <Printer data-icon="inline-start" aria-hidden="true" />{label("saleDocument.header.printSalesNote", "saleDocument.header.short")}</Button> };
    return { send: null, number: joined(null), menuItems: [], notices: failures, overlays, button: menuButton(issueLabel, <>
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
  const checkItem = (key: CheckKey) => <DropdownMenuItem key={key} disabled={check.isPending} onSelect={() => checkDocument(taxDocument)}>{t(check.isPending ? "saleDocument.checking" : key)}</DropdownMenuItem>;
  const noteItems = printSalesNote ? [<DropdownMenuItem key="print-sales-note" onSelect={printSalesNote}>{t("saleDocument.header.printSalesNote")}</DropdownMenuItem>] : [];

  const printButton = <Button id={saleDocumentButtonId} type="button" variant="outline" onClick={() => download(taxDocument, "pdf")}>
    <Printer data-icon="inline-start" aria-hidden="true" />{label("saleDocument.header.print", "saleDocument.header.short")}</Button>;

  // An order has one tax document: after a rejection nothing is issued again from here, and the document still prints as the record. No notice: the failure is in the logs.
  if (taxDocument.status === "rejected") return { send: null, button: printButton, menuItems: noteItems, number: joined(t("saleDocument.header.rejected", { number })), notices: failures, overlays };

  // A tax document still waiting for the provider (queued or unconfirmed) looks and prints like an issued one: the seller never waits on it.
  if (taxDocument.status === "queued" || taxDocument.status === "unconfirmed") {
    return { send: documentLine.send, number: joined(t(taxDocument.status === "queued" ? "saleDocument.header.sending" : "saleDocument.header.unconfirmed", { number })), notices: failures, overlays,
      menuItems: [...taxDocument.status === "unconfirmed" ? [checkItem("saleDocument.header.checkNow")] : [], ...noteItems], button: printButton };
  }

  const tax = taxDocument.taxAuthority?.kind;
  return {
    send: tax === "voided" ? null : documentLine.send,
    number: joined(tax === "voided" ? t("saleDocument.header.voidedNumber", { number }) : number),
    notices: failures, overlays,
    menuItems: [
      <DropdownMenuItem key="xml" onSelect={() => download(taxDocument, "xml")}>{t("saleDocument.downloadXml")}</DropdownMenuItem>,
      ...(tax === "pending" || tax === "stopped" ? [checkItem("saleDocument.header.checkSunat")] : []),
      ...noteItems,
    ],
    button: printButton,
  };
}
