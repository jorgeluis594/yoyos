import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { XIcon } from "lucide-react";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Select, SelectContent, SelectItem, SelectPortalContainer, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { TextLink } from "@core/app/components/ui/text-link";
import { accessRefusalKeys } from "@core/app/lib/access-refusal";
import { OrderDiscountRow, SaleDocumentDetailLines } from "@core/src/features/invoicing/presentation/sale-document-detail-lines";
import type { BuyerDocumentType, TaxDocumentKind } from "@core/src/features/invoicing/domain/sale-document";
import type { BuyerIssue } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import type { TaxBuyerJson, SaleDocumentCardJson } from "@core/src/features/invoicing/presentation/sale-document-card-json";
import { issueSaleDocumentMutation, saleDocumentCardRead, saleDocumentPreviewQuery, saleDocumentRefusal, type SaleDocumentRefusal } from "@core/src/features/invoicing/presentation/sale-document-client";

type Fields = Readonly<{
  consumer: Readonly<{ documentType: BuyerDocumentType; documentNumber: string; name: string }>;
  business: Readonly<{ taxId: string; legalName: string; address: string }>;
}>;
type FieldName = BuyerIssue["field"];
type Marks = Readonly<Partial<Record<FieldName, string>>>;
type Alerting = Readonly<{ text: string; tokenLink?: boolean }>;

// The short field (document type, RUC) and the field it qualifies share a row from 640 px; on a phone they stack.
const pairRow = "grid items-start gap-5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-3";

const documentTypes = ["national_id", "foreign_id", "passport"] as const satisfies readonly BuyerDocumentType[];

const blank: Fields = { consumer: { documentType: "national_id", documentNumber: "", name: "" }, business: { taxId: "", legalName: "", address: "" } };

/** The dialog fields a buyer prefills: the order's billing data. */
export function fieldsOf(buyer: TaxBuyerJson | null): Fields {
  if (buyer?.kind === "person") return { ...blank, consumer: { documentType: buyer.document.type, documentNumber: buyer.document.number, name: buyer.name } };
  if (buyer?.kind === "business") return { ...blank, business: { taxId: buyer.taxId, legalName: buyer.legalName, address: buyer.address ?? "" } };
  return blank;
}

const fieldIds: Readonly<Record<FieldName, string>> = { documentType: "sale-document-document-type", documentNumber: "sale-document-document-number", name: "sale-document-name",
  taxId: "sale-document-tax-id", legalName: "sale-document-legal-name", address: "sale-document-address" };
const fieldOrder: readonly FieldName[] = ["documentType", "documentNumber", "name", "taxId", "legalName", "address"];

export type IssueSaleDocumentDialogProps = Readonly<{
  /** The order's sale documents route. */
  path: string;
  /** The type the seller picked in the menu, and the buyer the fields start with: the order's billing data, or none. */
  type: TaxDocumentKind; initialBuyer?: TaxBuyerJson | null;
  /** «Configurar facturación»; it opens in a new tab so the dialog and its data stay. */
  settingsHref: string | null;
  money: (amount: number) => string;
  /** The dialog closes without issuing; focus goes back to the button that opened it. */
  onCancel: () => void;
  /** Core stored the document (queued, or its current state on a replay): the dialog closes, the card shows it and its PDF downloads. */
  onIssued: (card: SaleDocumentCardJson) => void;
  /** Another tab or user already issued one: the card reads the order again. */
  onHasTaxDocument: () => void;
  /** The order was cancelled while the dialog was open: it closes, says so, and the card reads the order again. */
  onOrderCancelled: () => void;
}>;

/** What the buyer block must have before sending, whatever the country: the buyer when the total passes the limit, both or neither of document and name, and a business's tax id and name. */
function presenceIssues(kind: TaxDocumentKind, buyer: Fields[TaxDocumentKind], total: number, limit: number): BuyerIssue[] {
  const filled = (value: string) => value.trim() !== "";
  if (kind === "business") {
    const business = buyer as Fields["business"];
    return [...filled(business.taxId) ? [] : [{ field: "taxId", rule: "required" } as const], ...filled(business.legalName) ? [] : [{ field: "legalName", rule: "required" } as const]];
  }
  const consumer = buyer as Fields["consumer"];
  const number = filled(consumer.documentNumber);
  const name = filled(consumer.name);
  if (!number && !name) return total > limit ? [{ field: "documentNumber", rule: "buyer_required" }, { field: "name", rule: "buyer_required" }] : [];
  return [...number ? [] : [{ field: "documentNumber", rule: "incomplete" } as const], ...name ? [] : [{ field: "name", rule: "incomplete" } as const]];
}

const dateText = (iso: string) => iso.split("-").reverse().join("/");

/** «Emitir boleta» or «Emitir factura», the type the seller picked in the menu: the buyer fields prefilled with the order's billing data, the detail the seller will issue and the send. One attempt per mount: its `saleDocumentId` makes a repeat safe. */
export function IssueSaleDocumentDialog({ path, type, initialBuyer = null, settingsHref, money, onCancel, onIssued, onHasTaxDocument, onOrderCancelled }: IssueSaleDocumentDialogProps) {
  const { t } = useTranslation();
  const [fields, setFields] = useState<Fields>(() => fieldsOf(initialBuyer));
  const queryClient = useQueryClient();
  const read = useQuery(saleDocumentPreviewQuery(path, type));
  // A detail being read again, or that could not be, is not the order's any more: it is not shown nor sent.
  const preview = read.isFetching || read.isError ? undefined : read.data;
  const send = useMutation(issueSaleDocumentMutation);
  const [sending, setSending] = useState(false);
  /** An issue without an answer whose card could not be read: nothing is sent again until it is. */
  const [unverified, setUnverified] = useState(false);
  // The modal traps outside clicks: the document type list opens inside it.
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const [marks, setMarks] = useState<Marks>({});
  const [markCount, setMarkCount] = useState(0);
  const [alert, setAlert] = useState<Alerting | null>(null);
  const saleDocumentId = useRef(crypto.randomUUID());
  const alertRef = useRef<HTMLDivElement>(null);

  // The order may have changed under the dialog.
  useEffect(() => {
    if (!read.error) return;
    const { code } = saleDocumentRefusal(read.error);
    if (code === "ORDER_CANCELLED") onOrderCancelled();
    else if (code === "ORDER_HAS_TAX_DOCUMENT") onHasTaxDocument();
  }, [read.error]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadFailure = read.isError ? saleDocumentRefusal(read.error).access : undefined;

  const fieldText = (issue: BuyerIssue): string => {
    const prefix = "saleDocument.dialog.errors.";
    if (issue.rule === "incomplete") return t(`${prefix}incomplete`);
    if (issue.rule === "buyer_required") return t(`${prefix}buyerRequired`);
    if (issue.rule === "required") return t(`${prefix}required`);
    if (issue.field === "documentNumber") return t(`${prefix}${fields.consumer.documentType}`);
    if (issue.field === "taxId") return t(`${prefix}taxId`);
    return t(`${prefix}tooLong`);
  };

  function show(issues: readonly BuyerIssue[]) {
    const next: Partial<Record<FieldName, string>> = {};
    for (const issue of issues) next[issue.field] = fieldText(issue);
    setMarks(next);
    return next;
  }
  const focusFirst = (next: Marks) => {
    const first = fieldOrder.find((field) => next[field]);
    if (first) setTimeout(() => document.getElementById(fieldIds[first])?.focus(), 0);
  };
  // Only what needs no country rules: presence. The format of each field is the server's to judge, and its issues come back marked on the same fields.
  const revalidate = (kind: TaxDocumentKind, total: number, limit: number) => {
    const issues = presenceIssues(kind, kind === "consumer" ? fields.consumer : fields.business, total, limit);
    const next = show(issues);
    return { valid: issues.length === 0, next };
  };

  const alertFocus = (next: Alerting) => { setAlert(next); setTimeout(() => alertRef.current?.focus(), 0); };

  /** The answer may have been lost after core stored the document: the card says what became of it. */
  async function verify() {
    alertFocus({ text: t("saleDocument.dialog.inDoubt", { type: t(`saleDocument.type.${type}`) }) });
    try {
      const card = await queryClient.fetchQuery(saleDocumentCardRead(path));
      setUnverified(false);
      if (card.kind === "tax_document" && card.taxDocument.id === saleDocumentId.current) onIssued(card);
      else alertFocus({ text: t("saleDocument.dialog.sendFailed") });
    } catch (error) {
      const { access } = saleDocumentRefusal(error);
      setUnverified(true);
      alertFocus({ text: access ? t(accessRefusalKeys[access]) : t("saleDocument.dialog.unverified", { type: t(`saleDocument.type.${type}`) }) });
    }
  }

  async function issue() {
    if (sending || !preview) return;
    if (unverified) { setSending(true); await verify(); setSending(false); return; }
    const { valid, next } = revalidate(type, preview.totals.total, preview.buyerRequiredAbove);
    if (!valid) { setAlert(null); setMarkCount(Object.keys(next).length); focusFirst(next); return; }
    setMarkCount(0); setAlert(null); setSending(true);
    try {
      onIssued(await send.mutateAsync({ path, saleDocumentId: saleDocumentId.current, kind: type, buyer: type === "consumer" ? fields.consumer : fields.business, expectedDigest: preview.digest }));
    } catch (error) { await refused(saleDocumentRefusal(error)); }
    setSending(false);
  }

  async function refused(error: SaleDocumentRefusal) {
    if (error.access) { alertFocus({ text: t(accessRefusalKeys[error.access]) }); return; }
    switch (error.code) {
      case "IN_DOUBT": await verify(); return;
      case "ORDER_CHANGED": {
        const fresh = error.preview;
        if (fresh) queryClient.setQueryData(saleDocumentPreviewQuery(path, type).queryKey, fresh);
        else void read.refetch();
        alertFocus({ text: t("saleDocument.dialog.orderChanged") });
        // A boleta whose new total crosses the limit marks its buyer block as required.
        if (fresh) {
          const { next } = revalidate(type, fresh.totals.total, fresh.buyerRequiredAbove);
          setMarkCount(Object.keys(next).length);
          focusFirst(next);
        }
        return;
      }
      case "ORDER_HAS_TAX_DOCUMENT": onHasTaxDocument(); return;
      case "ORDER_CANCELLED": onOrderCancelled(); return;
      case "NOTHING_TO_INVOICE": alertFocus({ text: t("saleDocument.dialog.nothingToInvoice") }); return;
      case "PROFILE_INCOMPLETE": alertFocus({ text: t("saleDocument.dialog.profileIncomplete"), tokenLink: true }); return;
      case "TOKEN_REFUSED": alertFocus({ text: t("saleDocument.dialog.tokenRefused") }); return;
      case "INVALID_BUYER": {
        const issues = (error.issues ?? []) as readonly BuyerIssue[];
        const next = show(issues);
        // Issues that land on no field of the dialog would leave it silent: say the send failed instead.
        if (Object.keys(next).length === 0) { alertFocus({ text: t("saleDocument.dialog.sendFailed") }); return; }
        setAlert(null);
        setMarkCount(Object.keys(next).length);
        focusFirst(next);
        return;
      }
      case "DOCUMENT_ID_CONFLICT": saleDocumentId.current = crypto.randomUUID(); alertFocus({ text: t("saleDocument.dialog.sendFailed") }); return;
      default: alertFocus({ text: t("saleDocument.dialog.sendFailed") });
    }
  }

  const set = <K extends TaxDocumentKind>(kind: K, patch: Partial<Fields[K]>) => { setFields((current) => ({ ...current, [kind]: { ...current[kind], ...patch } })); };
  const total = preview?.totals.total ?? 0;
  const required = type === "consumer" && preview !== undefined && total > preview.buyerRequiredAbove;

  const field = (name: FieldName, label: string, control: (props: { id: string; invalid: boolean; describedBy: string | undefined }) => React.ReactNode, hint?: string) => {
    const mark = marks[name];
    const id = fieldIds[name];
    return <Field data-invalid={mark ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {control({ id, invalid: Boolean(mark), describedBy: mark ? `${id}-error` : hint ? `${id}-hint` : undefined })}
      {mark ? <FieldError id={`${id}-error`}>{mark}</FieldError> : hint ? <p id={`${id}-hint`} className="text-sm text-muted-foreground">{hint}</p> : null}
    </Field>;
  };
  const text = (name: Exclude<FieldName, "documentType">, kind: TaxDocumentKind, label: string, value: string, hint?: string, inputMode?: "numeric") => field(name, label, ({ id, invalid, describedBy }) =>
    <Input id={id} value={value} inputMode={inputMode} autoComplete="off" aria-invalid={invalid || undefined} aria-describedby={describedBy} disabled={sending}
      onChange={(event) => set(kind, { [name]: event.target.value } as never)} />, hint);

  const buyerHint = required ? t("saleDocument.dialog.requiredHint") : t("saleDocument.dialog.consumerHint");

  return <Dialog open onOpenChange={(open) => { if (!open && !sending) onCancel(); }}>
    <DialogContent ref={setContent} aria-describedby="issue-sale-document-description" closeLabel={undefined}
      className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 p-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-none max-sm:rounded-none sm:max-w-xl"
      onOpenAutoFocus={(event) => { event.preventDefault(); document.getElementById(fieldIds[type === "consumer" ? "documentNumber" : "taxId"])?.focus(); }} onCloseAutoFocus={(event) => event.preventDefault()}
      onEscapeKeyDown={(event) => { if (sending) event.preventDefault(); }} onInteractOutside={(event) => { if (sending) event.preventDefault(); }}>
      <DialogHeader className="border-b p-4 pr-16 sm:p-6 sm:pr-16">
        <DialogTitle className="text-lg font-semibold">{t(`saleDocument.dialog.title.${type}`)}</DialogTitle>
        <DialogDescription id="issue-sale-document-description" className="sr-only">{t("saleDocument.dialog.description")}</DialogDescription>
      </DialogHeader>
      <Button type="button" variant="ghost" size="icon-sm" className="absolute top-3 right-3 min-h-touch min-w-touch" aria-label={t("saleDocument.dialog.close")} disabled={sending} onClick={onCancel}><XIcon aria-hidden="true" /></Button>
      <SelectPortalContainer.Provider value={content}>
      <div className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto p-4 sm:p-6">
        {alert && <Alert ref={alertRef} variant="destructive" role="alert" tabIndex={-1} className="outline-none"><AlertDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{alert.text}</span>
          {alert.tokenLink && (settingsHref === null ? <span>{t("sectionRefused.askAdministrator")}</span>
            : <TextLink asChild><a href={settingsHref} target="_blank" rel="noopener noreferrer">{t("saleDocument.configure")}</a></TextLink>)}
        </AlertDescription></Alert>}
        {markCount > 0 && <p role="alert" className="text-sm text-destructive">{t("saleDocument.dialog.invalid", { count: markCount })}</p>}
        {type === "consumer" ? <>
          <div className={pairRow}>
          {field("documentType", t("saleDocument.dialog.documentType"), ({ id, invalid, describedBy }) =>
            <Select items={documentTypes.map((value) => ({ value, label: t(`saleDocument.dialog.documentTypes.${value}`) }))} value={fields.consumer.documentType} disabled={sending}
              onValueChange={(value) => { if (value) set("consumer", { documentType: value as BuyerDocumentType }); }}>
              <SelectTrigger id={id} className="w-full" aria-invalid={invalid || undefined} aria-describedby={describedBy}><SelectValue /></SelectTrigger>
              <SelectContent>{documentTypes.map((value) => <SelectItem key={value} value={value}>{t(`saleDocument.dialog.documentTypes.${value}`)}</SelectItem>)}</SelectContent>
            </Select>)}
          {text("documentNumber", "consumer", t("saleDocument.dialog.documentNumber"), fields.consumer.documentNumber, buyerHint)}
          </div>
          {text("name", "consumer", t("saleDocument.dialog.name"), fields.consumer.name)}
        </> : <>
          <div className={pairRow}>
          {text("taxId", "business", t("saleDocument.dialog.taxId"), fields.business.taxId, undefined, "numeric")}
          {text("legalName", "business", t("saleDocument.dialog.legalName"), fields.business.legalName)}
          </div>
          {text("address", "business", t("saleDocument.dialog.address"), fields.business.address)}
        </>}
        <section aria-labelledby="sale-document-detail-title" className="grid gap-2">
          <h3 id="sale-document-detail-title" className="text-base font-semibold">{t("saleDocument.dialog.detail")}</h3>
          <div role="status" aria-live="polite" className="text-sm text-muted-foreground empty:hidden">{read.isFetching ? t("saleDocument.dialog.loading") : ""}</div>
          {read.isError && !read.isFetching && <div className="flex flex-wrap items-center gap-3"><p role="alert" className="text-sm text-destructive">{loadFailure ? t(accessRefusalKeys[loadFailure]) : t("saleDocument.dialog.loadFailed")}</p>
            <Button type="button" variant="outline" onClick={() => void read.refetch()}>{t("saleDocument.retry")}</Button></div>}
          {preview && <>
            <SaleDocumentDetailLines lines={preview.lines} quantityKey="saleDocument.dialog.lineQuantity" money={money} />
            <dl className="grid gap-1 text-sm">
              <OrderDiscountRow lines={preview.lines} money={money} />
              <div className="flex justify-between"><dt>{t("saleDocument.dialog.taxable")}</dt><dd className="tabular-nums">{money(preview.totals.taxable)}</dd></div>
              <div className="flex justify-between"><dt>{t("saleDocument.dialog.tax")}</dt><dd className="tabular-nums">{money(preview.totals.tax)}</dd></div>
              <div className="flex justify-between font-semibold"><dt>{t("saleDocument.dialog.total")}</dt><dd className="tabular-nums">{money(preview.totals.total)}</dd></div>
            </dl>
            <p className="text-sm text-muted-foreground">{t("saleDocument.dialog.series", { series: preview.series })}</p>
            <p className="text-sm text-muted-foreground">{t("saleDocument.dialog.issueDate", { date: dateText(preview.issueDate) })}</p>
          </>}
        </section>
      </div>
      </SelectPortalContainer.Provider>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t p-4 sm:p-6">
        <Button type="button" variant="outline" className="min-h-touch" disabled={sending} onClick={onCancel}>{t("saleDocument.dialog.cancel")}</Button>
        <Button type="button" className="min-h-touch" disabled={!preview} aria-busy={sending || undefined} aria-disabled={sending || undefined} onClick={() => void issue()}>
          {t(unverified ? "saleDocument.dialog.verify" : sending ? "saleDocument.dialog.issuing" : type === "consumer" ? "saleDocument.dialog.issueConsumer" : "saleDocument.dialog.issueBusiness")}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
