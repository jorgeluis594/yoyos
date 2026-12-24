import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { XIcon } from "lucide-react";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { accessRefusalKeys } from "@core/app/lib/access-refusal";
import { maxCustomerNameLength } from "@core/src/features/invoicing/domain/sales-note";
import { OrderDiscountRow, SaleDocumentDetailLines } from "@core/src/features/invoicing/presentation/sale-document-detail-lines";
import { issueSalesNoteMutation, saleDocumentCardRead, saleDocumentRefusal, salesNotePreviewQuery, type SaleDocumentRefusal } from "@core/src/features/invoicing/presentation/sale-document-client";
import type { SalesNoteRowJson } from "@core/src/features/invoicing/presentation/schemas";

export type IssueSalesNoteDialogProps = Readonly<{
  /** The order's nota de venta route. */
  path: string;
  /** The order's sale documents route: after an answer that may have been lost, its card says whether the note was stored. */
  cardPath: string;
  /** «Cliente» starts as the order customer's name; empty prints «Público general». */
  initialCustomerName: string;
  money: (amount: number) => string;
  /** The dialog closes without issuing; focus goes back to the button that opened it. */
  onCancel: () => void;
  /** Core stored the note (or answered the stored one on a replay): the dialog closes, the header shows it and its PDF downloads. */
  onIssued: (note: SalesNoteRowJson) => void;
  /** Another tab or user already issued a nota de venta, or a boleta or factura: the header reads the order again. */
  onHasSalesNote: () => void;
  onHasTaxDocument: () => void;
  /** The order was cancelled while the dialog was open: it closes, says so, and the header reads the order again. */
  onOrderCancelled: () => void;
}>;

type Alerting = Readonly<{ text: string }>;

const dateText = (iso: string) => iso.split("-").reverse().join("/");

/** «Emitir nota de venta»: «Cliente», the detail the seller will issue and the send. One attempt per mount: its `documentId` makes a repeat safe. */
export function IssueSalesNoteDialog({ path, cardPath, initialCustomerName, money, onCancel, onIssued, onHasSalesNote, onHasTaxDocument, onOrderCancelled }: IssueSalesNoteDialogProps) {
  const { t } = useTranslation();
  const [customer, setCustomer] = useState(initialCustomerName.slice(0, maxCustomerNameLength));
  const [customerError, setCustomerError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const read = useQuery(salesNotePreviewQuery(path));
  // A detail being read again, or that could not be, is not the order's any more: it is not shown nor sent.
  const preview = read.isFetching || read.isError ? undefined : read.data;
  const send = useMutation(issueSalesNoteMutation);
  const [sending, setSending] = useState(false);
  /** An issue without an answer whose card could not be read: nothing is sent again until it is. */
  const [unverified, setUnverified] = useState(false);
  const [alert, setAlert] = useState<Alerting | null>(null);
  const documentId = useRef(crypto.randomUUID());
  const alertRef = useRef<HTMLDivElement>(null);

  // The order may have changed under the dialog.
  useEffect(() => {
    if (!read.error) return;
    const { code } = saleDocumentRefusal(read.error);
    if (code === "ORDER_CANCELLED") onOrderCancelled();
    else if (code === "ORDER_HAS_SALES_NOTE") onHasSalesNote();
    else if (code === "ORDER_HAS_TAX_DOCUMENT") onHasTaxDocument();
  }, [read.error]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadFailure = read.isError ? saleDocumentRefusal(read.error).access : undefined;

  const alertFocus = (next: Alerting) => { setAlert(next); setTimeout(() => alertRef.current?.focus(), 0); };

  /** The answer may have been lost after core stored the note: the order's documents say what became of it. */
  async function verify() {
    alertFocus({ text: t("saleDocument.salesNoteDialog.inDoubt") });
    try {
      const card = await queryClient.fetchQuery(saleDocumentCardRead(cardPath));
      setUnverified(false);
      const stored = card.kind !== "unavailable" ? card.salesNote : null;
      if (stored && stored.id === documentId.current) onIssued(stored);
      else alertFocus({ text: t("saleDocument.salesNoteDialog.sendFailed") });
    } catch (error) {
      const { access } = saleDocumentRefusal(error);
      setUnverified(true);
      alertFocus({ text: access ? t(accessRefusalKeys[access]) : t("saleDocument.salesNoteDialog.unverified") });
    }
  }

  async function issue() {
    if (sending || !preview) return;
    setCustomerError(null); setSending(true);
    if (unverified) { await verify(); setSending(false); return; }
    setAlert(null);
    try {
      const { salesNote } = await send.mutateAsync({ path, documentId: documentId.current, customerName: customer, expectedDigest: preview.digest });
      onIssued(salesNote);
    } catch (error) { await refused(saleDocumentRefusal(error)); }
    setSending(false);
  }

  async function refused(error: SaleDocumentRefusal) {
    if (error.access) { alertFocus({ text: t(accessRefusalKeys[error.access]) }); return; }
    switch (error.code) {
      case "IN_DOUBT": await verify(); return;
      case "ORDER_CHANGED":
        if (error.salesNotePreview) queryClient.setQueryData(salesNotePreviewQuery(path).queryKey, error.salesNotePreview); else void read.refetch();
        alertFocus({ text: t("saleDocument.salesNoteDialog.orderChanged") });
        return;
      case "ORDER_HAS_SALES_NOTE": onHasSalesNote(); return;
      case "ORDER_HAS_TAX_DOCUMENT": onHasTaxDocument(); return;
      case "ORDER_CANCELLED": onOrderCancelled(); return;
      case "NOTHING_TO_INVOICE": alertFocus({ text: t("saleDocument.salesNoteDialog.nothingToInvoice") }); return;
      case "INVALID_CUSTOMER": setCustomerError(t("saleDocument.salesNoteDialog.tooLong")); document.getElementById("sales-note-customer")?.focus(); return;
      case "DOCUMENT_ID_CONFLICT": documentId.current = crypto.randomUUID(); alertFocus({ text: t("saleDocument.salesNoteDialog.sendFailed") }); return;
      default: alertFocus({ text: t("saleDocument.salesNoteDialog.sendFailed") });
    }
  }

  const describedBy = customerError ? "sales-note-customer-error" : "sales-note-customer-hint";
  return <Dialog open onOpenChange={(open) => { if (!open && !sending) onCancel(); }}>
    <DialogContent aria-describedby="issue-sales-note-description" closeLabel={undefined}
      className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 p-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-none max-sm:rounded-none sm:max-w-xl"
      onOpenAutoFocus={(event) => { event.preventDefault(); document.getElementById("sales-note-customer")?.focus(); }} onCloseAutoFocus={(event) => event.preventDefault()}
      onEscapeKeyDown={(event) => { if (sending) event.preventDefault(); }} onInteractOutside={(event) => { if (sending) event.preventDefault(); }}>
      <DialogHeader className="border-b p-4 pr-16 sm:p-6 sm:pr-16">
        <DialogTitle className="text-lg font-semibold">{t("saleDocument.salesNoteDialog.title")}</DialogTitle>
        <DialogDescription id="issue-sales-note-description" className="sr-only">{t("saleDocument.salesNoteDialog.description")}</DialogDescription>
      </DialogHeader>
      <Button type="button" variant="ghost" size="icon-sm" className="absolute top-3 right-3 min-h-touch min-w-touch" aria-label={t("saleDocument.salesNoteDialog.close")} disabled={sending} onClick={onCancel}><XIcon aria-hidden="true" /></Button>
      <div className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto p-4 sm:p-6">
        {alert && <Alert ref={alertRef} variant="destructive" role="alert" tabIndex={-1} className="outline-none"><AlertDescription>{alert.text}</AlertDescription></Alert>}
        <Field data-invalid={customerError ? true : undefined}>
          <FieldLabel htmlFor="sales-note-customer">{t("saleDocument.salesNoteDialog.customer")}</FieldLabel>
          <Input id="sales-note-customer" value={customer} maxLength={maxCustomerNameLength} autoComplete="off" disabled={sending} aria-invalid={customerError ? true : undefined} aria-describedby={describedBy}
            onChange={(event) => { setCustomer(event.target.value); setCustomerError(null); }} />
          {customerError ? <FieldError id="sales-note-customer-error">{customerError}</FieldError>
            : <p id="sales-note-customer-hint" className="text-sm text-muted-foreground">{t("saleDocument.salesNoteDialog.customerHint")}</p>}
        </Field>
        <section aria-labelledby="sales-note-detail-title" className="grid gap-2">
          <h3 id="sales-note-detail-title" className="text-base font-semibold">{t("saleDocument.salesNoteDialog.detail")}</h3>
          <div role="status" aria-live="polite" className="text-sm text-muted-foreground empty:hidden">{read.isFetching ? t("saleDocument.salesNoteDialog.loading") : ""}</div>
          {read.isError && !read.isFetching && <div className="flex flex-wrap items-center gap-3"><p role="alert" className="text-sm text-destructive">{loadFailure ? t(accessRefusalKeys[loadFailure]) : t("saleDocument.salesNoteDialog.loadFailed")}</p>
            <Button type="button" variant="outline" onClick={() => void read.refetch()}>{t("saleDocument.retry")}</Button></div>}
          {preview && <>
            <SaleDocumentDetailLines lines={preview.lines} quantityKey="saleDocument.salesNoteDialog.lineQuantity" money={money} />
            <dl className="grid gap-1 text-sm"><OrderDiscountRow lines={preview.lines} money={money} /><div className="flex justify-between font-semibold"><dt>{t("saleDocument.salesNoteDialog.total")}</dt><dd className="tabular-nums">{money(preview.total)}</dd></div></dl>
            <p className="text-sm text-muted-foreground">{t("saleDocument.salesNoteDialog.series", { series: preview.series })}</p>
            <p className="text-sm text-muted-foreground">{t("saleDocument.salesNoteDialog.issueDate", { date: dateText(preview.issueDate) })}</p>
          </>}
        </section>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t p-4 sm:p-6">
        <Button type="button" variant="outline" className="min-h-touch" disabled={sending} onClick={onCancel}>{t("saleDocument.salesNoteDialog.cancel")}</Button>
        <Button type="button" className="min-h-touch" disabled={!preview} aria-busy={sending || undefined} aria-disabled={sending || undefined} onClick={() => void issue()}>
          {t(unverified ? "saleDocument.salesNoteDialog.verify" : sending ? "saleDocument.salesNoteDialog.issuing" : "saleDocument.salesNoteDialog.issue")}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
