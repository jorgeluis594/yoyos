import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { XIcon } from "lucide-react";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { maxCustomerNameLength } from "@core/src/features/invoicing/domain/sales-note";
import type { SaleDocumentApi, SaleDocumentApiError, SalesNoteApi } from "@core/src/features/invoicing/presentation/sale-document-client";
import type { SalesNotePreviewJson, SalesNoteRowJson } from "@core/src/features/invoicing/presentation/schemas";

export type IssueSalesNoteDialogProps = Readonly<{
  api: SalesNoteApi;
  /** Reads the order's documents again: after an answer that may have been lost, it says whether the note was stored. */
  readCard: SaleDocumentApi["read"];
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
export function IssueSalesNoteDialog({ api, readCard, initialCustomerName, money, onCancel, onIssued, onHasSalesNote, onHasTaxDocument, onOrderCancelled }: IssueSalesNoteDialogProps) {
  const { t } = useTranslation();
  const [customer, setCustomer] = useState(initialCustomerName.slice(0, maxCustomerNameLength));
  const [customerError, setCustomerError] = useState<string | null>(null);
  const [preview, setPreview] = useState<SalesNotePreviewJson | null>(null);
  const [load, setLoad] = useState<"loading" | "failed" | "ready">("loading");
  const [sending, setSending] = useState(false);
  const [alert, setAlert] = useState<Alerting | null>(null);
  const documentId = useRef(crypto.randomUUID());
  const alertRef = useRef<HTMLDivElement>(null);

  function received(result: Awaited<ReturnType<SalesNoteApi["preview"]>>) {
    if (result.success) { setPreview(result.data); setLoad("ready"); return; }
    switch (result.error.code) {
      case "ORDER_CANCELLED": onOrderCancelled(); return;
      case "ORDER_HAS_SALES_NOTE": onHasSalesNote(); return;
      case "ORDER_HAS_TAX_DOCUMENT": onHasTaxDocument(); return;
      default: setLoad("failed");
    }
  }
  async function loadPreview() { setLoad("loading"); received(await api.preview()); }
  // The dialog opens already «loading»: the first answer only fills it in.
  useEffect(() => { void api.preview().then(received); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const alertFocus = (next: Alerting) => { setAlert(next); setTimeout(() => alertRef.current?.focus(), 0); };

  async function issue() {
    if (sending || !preview) return;
    setAlert(null); setCustomerError(null); setSending(true);
    const answer = await api.issue({ documentId: documentId.current, customerName: customer, expectedDigest: preview.digest });
    if (answer.success) { setSending(false); onIssued(answer.data); return; }
    await refused(answer.error);
    setSending(false);
  }

  async function refused(error: SaleDocumentApiError) {
    switch (error.code) {
      case "no_answer": {
        // The answer may have been lost after core stored the note: the order's documents say what became of it.
        alertFocus({ text: t("saleDocument.salesNoteDialog.inDoubt") });
        const read = await readCard();
        const stored = read.success && read.data.kind !== "unavailable" ? read.data.salesNote : null;
        if (stored && stored.id === documentId.current) { onIssued(stored); return; }
        alertFocus({ text: t("saleDocument.salesNoteDialog.sendFailed") });
        return;
      }
      case "ORDER_CHANGED":
        if (error.salesNotePreview) setPreview(error.salesNotePreview); else void loadPreview();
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
          <div role="status" aria-live="polite" className="text-sm text-muted-foreground empty:hidden">{load === "loading" ? t("saleDocument.salesNoteDialog.loading") : ""}</div>
          {load === "failed" && !preview && <div className="flex flex-wrap items-center gap-3"><p role="alert" className="text-sm text-destructive">{t("saleDocument.salesNoteDialog.loadFailed")}</p>
            <Button type="button" variant="outline" onClick={() => void loadPreview()}>{t("saleDocument.retry")}</Button></div>}
          {preview && <>
            <ul className="divide-y">{preview.lines.map((line, index) => <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
              <span className="min-w-0 flex-1">{line.description}</span>
              <span className="text-sm text-muted-foreground tabular-nums">{t("saleDocument.salesNoteDialog.lineQuantity", { quantity: line.quantity, price: money(line.unitPrice) })}</span>
              <span className="tabular-nums">{money(line.total)}</span>
            </li>)}</ul>
            <dl className="grid gap-1 text-sm"><div className="flex justify-between font-semibold"><dt>{t("saleDocument.salesNoteDialog.total")}</dt><dd className="tabular-nums">{money(preview.total)}</dd></div></dl>
            <p className="text-sm text-muted-foreground">{t("saleDocument.salesNoteDialog.series", { series: preview.series })}</p>
            <p className="text-sm text-muted-foreground">{t("saleDocument.salesNoteDialog.issueDate", { date: dateText(preview.issueDate) })}</p>
          </>}
        </section>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t p-4 sm:p-6">
        <Button type="button" variant="outline" className="min-h-touch" disabled={sending} onClick={onCancel}>{t("saleDocument.salesNoteDialog.cancel")}</Button>
        <Button type="button" className="min-h-touch" disabled={!preview} aria-busy={sending || undefined} aria-disabled={sending || undefined} onClick={() => void issue()}>
          {t(sending ? "saleDocument.salesNoteDialog.issuing" : "saleDocument.salesNoteDialog.issue")}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
