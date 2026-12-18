import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { XIcon } from "lucide-react";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel, controlClass } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@core/app/components/ui/tabs";
import { TextLink } from "@core/app/components/ui/text-link";
import type { BuyerDocumentType, ReceiptKind } from "@core/src/features/invoicing/domain/receipt";
import type { BuyerIssue } from "@core/src/features/invoicing/domain/receipt-rules";
import type { ReceiptBuyerJson, ReceiptCardJson } from "@core/src/features/invoicing/presentation/receipt-card-json";
import type { ReceiptApi, ReceiptApiError } from "@core/src/features/invoicing/presentation/receipt-client";
import type { ReceiptPreviewJson } from "@core/src/features/invoicing/presentation/schemas";

type Fields = Readonly<{
  consumer: Readonly<{ documentType: BuyerDocumentType; documentNumber: string; name: string }>;
  business: Readonly<{ taxId: string; legalName: string; address: string }>;
}>;
type FieldName = BuyerIssue["field"];
type Marks = Readonly<Partial<Record<FieldName, string>>>;
type Previews = Readonly<Partial<Record<ReceiptKind, ReceiptPreviewJson>>>;
type Alerting = Readonly<{ text: string; tokenLink?: boolean }>;

const blank: Fields = { consumer: { documentType: "national_id", documentNumber: "", name: "" }, business: { taxId: "", legalName: "", address: "" } };

/** The dialog fields a buyer prefills: the order's billing data. */
export function fieldsOf(buyer: ReceiptBuyerJson | null): Fields {
  if (buyer?.kind === "person") return { ...blank, consumer: { documentType: buyer.document.type, documentNumber: buyer.document.number, name: buyer.name } };
  if (buyer?.kind === "business") return { ...blank, business: { taxId: buyer.taxId, legalName: buyer.legalName, address: buyer.address ?? "" } };
  return blank;
}

const fieldIds: Readonly<Record<FieldName, string>> = { documentType: "receipt-document-type", documentNumber: "receipt-document-number", name: "receipt-name",
  taxId: "receipt-tax-id", legalName: "receipt-legal-name", address: "receipt-address" };
const fieldOrder: readonly FieldName[] = ["documentType", "documentNumber", "name", "taxId", "legalName", "address"];

export type IssueReceiptDialogProps = Readonly<{
  api: ReceiptApi;
  /** The type the dialog opens on and the buyer it starts with: the order's billing data, or none. */
  initialType?: ReceiptKind; initialBuyer?: ReceiptBuyerJson | null;
  /** «Configurar facturación»; it opens in a new tab so the dialog and its data stay. */
  settingsHref: string;
  money: (amount: number) => string;
  /** The dialog closes without issuing; focus goes back to the button that opened it. */
  onCancel: () => void;
  /** Core stored the document (queued, or its current state on a replay): the dialog closes, the card shows it and its PDF downloads. */
  onIssued: (card: ReceiptCardJson) => void;
  /** Another tab or user already issued one: the card reads the order again. */
  onHasReceipt: () => void;
  /** The order was cancelled while the dialog was open: it closes, says so, and the card reads the order again. */
  onOrderCancelled: () => void;
}>;

/** What the buyer block must have before sending, whatever the country: the buyer when the total passes the limit, both or neither of document and name, and a business's tax id and name. */
function presenceIssues(kind: ReceiptKind, buyer: Fields[ReceiptKind], total: number, limit: number): BuyerIssue[] {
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

/** «Emitir boleta o factura»: the tabs, the buyer block, the detail the seller will issue and the send. One attempt per mount: its `receiptId` makes a repeat safe. */
export function IssueReceiptDialog({ api, initialType = "consumer", initialBuyer = null, settingsHref, money, onCancel, onIssued, onHasReceipt, onOrderCancelled }: IssueReceiptDialogProps) {
  const { t } = useTranslation();
  const [type, setType] = useState<ReceiptKind>(initialType);
  const [fields, setFields] = useState<Fields>(() => fieldsOf(initialBuyer));
  const [previews, setPreviews] = useState<Previews>({});
  // Loading is kept per receipt kind: a late answer of one tab never changes what the other shows.
  const [loadStates, setLoadStates] = useState<Partial<Record<ReceiptKind, "loading" | "failed">>>({ [initialType]: "loading" });
  const [sending, setSending] = useState(false);
  const [marks, setMarks] = useState<Marks>({});
  const [markCount, setMarkCount] = useState(0);
  const [alert, setAlert] = useState<Alerting | null>(null);
  const receiptId = useRef(crypto.randomUUID());
  const alertRef = useRef<HTMLDivElement>(null);
  const preview = previews[type];
  const loading = loadStates[type] ?? "ready";

  type PreviewAnswer = Awaited<ReturnType<ReceiptApi["preview"]>>;
  function received(kind: ReceiptKind, result: PreviewAnswer) {
    if (result.success) {
      setPreviews((current) => ({ ...current, [kind]: result.data }));
      setLoadStates((current) => ({ ...current, [kind]: undefined }));
    } else if (result.error.code === "ORDER_CANCELLED") onOrderCancelled();
    else if (result.error.code === "ORDER_HAS_RECEIPT") onHasReceipt();
    else setLoadStates((current) => ({ ...current, [kind]: "failed" }));
  }
  async function loadPreview(kind: ReceiptKind) {
    setLoadStates((current) => ({ ...current, [kind]: "loading" }));
    received(kind, await api.preview(kind));
  }
  // The dialog opens already «loading»: the first answer only fills it in.
  useEffect(() => { void api.preview(initialType).then((result) => received(initialType, result)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const fieldText = (issue: BuyerIssue): string => {
    const prefix = "orderReceipt.dialog.errors.";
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
  const revalidate = (kind: ReceiptKind, total: number, limit: number) => {
    const issues = presenceIssues(kind, kind === "consumer" ? fields.consumer : fields.business, total, limit);
    const next = show(issues);
    return { valid: issues.length === 0, next };
  };

  const alertFocus = (next: Alerting) => { setAlert(next); setTimeout(() => alertRef.current?.focus(), 0); };

  async function issue() {
    if (sending || !preview) return;
    const { valid, next } = revalidate(type, preview.totals.total, preview.buyerRequiredAbove);
    if (!valid) { setAlert(null); setMarkCount(Object.keys(next).length); focusFirst(next); return; }
    setMarkCount(0); setAlert(null); setSending(true);
    const answer = await api.issue({ receiptId: receiptId.current, receiptKind: type, buyer: type === "consumer" ? fields.consumer : fields.business, expectedDigest: preview.digest });
    if (answer.success) { setSending(false); onIssued(answer.data); return; }
    await refused(answer.error);
    setSending(false);
  }

  async function refused(error: ReceiptApiError) {
    switch (error.code) {
      case "no_answer": {
        // The answer may have been lost after core stored the document: the card says what became of it.
        alertFocus({ text: t("orderReceipt.dialog.inDoubt", { type: t(`orderReceipt.type.${type}`) }) });
        const read = await api.read();
        if (read.success && read.data.kind === "receipt" && read.data.receipt.id === receiptId.current) { onIssued(read.data); return; }
        alertFocus({ text: t("orderReceipt.dialog.sendFailed") });
        return;
      }
      case "ORDER_CHANGED": {
        const fresh = error.preview;
        setPreviews(fresh ? { [type]: fresh } : {});
        if (!fresh) void loadPreview(type);
        alertFocus({ text: t("orderReceipt.dialog.orderChanged") });
        // A boleta whose new total crosses the limit marks its buyer block as required.
        if (fresh) {
          const { next } = revalidate(type, fresh.totals.total, fresh.buyerRequiredAbove);
          setMarkCount(Object.keys(next).length);
          focusFirst(next);
        }
        return;
      }
      case "ORDER_HAS_RECEIPT": onHasReceipt(); return;
      case "ORDER_CANCELLED": onOrderCancelled(); return;
      case "NOTHING_TO_INVOICE": alertFocus({ text: t("orderReceipt.dialog.nothingToInvoice") }); return;
      case "PROFILE_INCOMPLETE": alertFocus({ text: t("orderReceipt.dialog.profileIncomplete"), tokenLink: true }); return;
      case "TOKEN_REFUSED": alertFocus({ text: t("orderReceipt.dialog.tokenRefused") }); return;
      case "INVALID_BUYER": {
        const issues = (error.issues ?? []) as readonly BuyerIssue[];
        const next = show(issues);
        // Issues that land on no field of the dialog would leave it silent: say the send failed instead.
        if (Object.keys(next).length === 0) { alertFocus({ text: t("orderReceipt.dialog.sendFailed") }); return; }
        setAlert(null);
        setMarkCount(Object.keys(next).length);
        focusFirst(next);
        return;
      }
      case "RECEIPT_ID_CONFLICT": receiptId.current = crypto.randomUUID(); alertFocus({ text: t("orderReceipt.dialog.sendFailed") }); return;
      default: alertFocus({ text: t("orderReceipt.dialog.sendFailed") });
    }
  }

  function chooseType(next: ReceiptKind) {
    if (sending || next === type) return;
    setType(next); setMarks({}); setMarkCount(0);
    if (!previews[next] && loadStates[next] !== "loading") void loadPreview(next);
  }

  const set = <K extends ReceiptKind>(kind: K, patch: Partial<Fields[K]>) => { setFields((current) => ({ ...current, [kind]: { ...current[kind], ...patch } })); };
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
  const text = (name: Exclude<FieldName, "documentType">, kind: ReceiptKind, label: string, value: string, hint?: string, inputMode?: "numeric") => field(name, label, ({ id, invalid, describedBy }) =>
    <Input id={id} value={value} inputMode={inputMode} autoComplete="off" aria-invalid={invalid || undefined} aria-describedby={describedBy} disabled={sending}
      onChange={(event) => set(kind, { [name]: event.target.value } as never)} />, hint);

  const buyerHint = required ? t("orderReceipt.dialog.requiredHint") : t("orderReceipt.dialog.consumerHint");

  return <Dialog open onOpenChange={(open) => { if (!open && !sending) onCancel(); }}>
    <DialogContent aria-describedby="issue-receipt-description" closeLabel={undefined}
      className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 p-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-none max-sm:rounded-none sm:max-w-xl"
      onOpenAutoFocus={(event) => { event.preventDefault(); document.getElementById(`receipt-tab-${type}`)?.focus(); }} onCloseAutoFocus={(event) => event.preventDefault()}
      onEscapeKeyDown={(event) => { if (sending) event.preventDefault(); }} onInteractOutside={(event) => { if (sending) event.preventDefault(); }}>
      <DialogHeader className="border-b p-4 pr-16 sm:p-6 sm:pr-16">
        <DialogTitle className="text-lg font-semibold">{t("orderReceipt.dialog.title")}</DialogTitle>
        <DialogDescription id="issue-receipt-description" className="sr-only">{t("orderReceipt.dialog.description")}</DialogDescription>
      </DialogHeader>
      <Button type="button" variant="ghost" size="icon-sm" className="absolute top-3 right-3 min-h-touch min-w-touch" aria-label={t("orderReceipt.dialog.close")} disabled={sending} onClick={onCancel}><XIcon aria-hidden="true" /></Button>
      <div className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto p-4 sm:p-6">
        {alert && <Alert ref={alertRef} variant="destructive" role="alert" tabIndex={-1} className="outline-none"><AlertDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{alert.text}</span>
          {alert.tokenLink && <TextLink asChild><a href={settingsHref} target="_blank" rel="noopener noreferrer">{t("orderReceipt.configure")}</a></TextLink>}
        </AlertDescription></Alert>}
        {markCount > 0 && <p role="alert" className="text-sm text-destructive">{t("orderReceipt.dialog.invalid", { count: markCount })}</p>}
        <Tabs value={type} className="gap-4" onValueChange={(value) => chooseType(value as ReceiptKind)}>
          <TabsList aria-label={t("orderReceipt.dialog.tabs")} className="w-full group-data-horizontal/tabs:h-auto">
            {(["consumer", "business"] as const).map((value) => <TabsTrigger key={value} id={`receipt-tab-${value}`} value={value} disabled={sending} className="min-h-touch">{t(`orderReceipt.typeTitle.${value}`)}</TabsTrigger>)}
          </TabsList>
          <TabsContent value="consumer" className="grid gap-4">
            <h3 className="text-base font-semibold">{t("orderReceipt.dialog.buyer")}</h3>
            {field("documentType", t("orderReceipt.dialog.documentType"), ({ id, invalid, describedBy }) =>
              <select id={id} data-slot="select" className={controlClass} value={fields.consumer.documentType} disabled={sending} aria-invalid={invalid || undefined} aria-describedby={describedBy}
                onChange={(event) => set("consumer", { documentType: event.target.value as BuyerDocumentType })}>
                {(["national_id", "foreign_id", "passport"] as const).map((value) => <option key={value} value={value}>{t(`orderReceipt.dialog.documentTypes.${value}`)}</option>)}
              </select>)}
            {text("documentNumber", "consumer", t("orderReceipt.dialog.documentNumber"), fields.consumer.documentNumber, buyerHint)}
            {text("name", "consumer", t("orderReceipt.dialog.name"), fields.consumer.name)}
          </TabsContent>
          <TabsContent value="business" className="grid gap-4">
            <h3 className="text-base font-semibold">{t("orderReceipt.dialog.buyer")}</h3>
            {text("taxId", "business", t("orderReceipt.dialog.taxId"), fields.business.taxId, undefined, "numeric")}
            {text("legalName", "business", t("orderReceipt.dialog.legalName"), fields.business.legalName)}
            {text("address", "business", t("orderReceipt.dialog.address"), fields.business.address)}
          </TabsContent>
        </Tabs>
        <section aria-labelledby="receipt-detail-title" className="grid gap-2">
          <h3 id="receipt-detail-title" className="text-base font-semibold">{t("orderReceipt.dialog.detail")}</h3>
          <div role="status" aria-live="polite" className="text-sm text-muted-foreground empty:hidden">{loading === "loading" ? t("orderReceipt.dialog.loading") : ""}</div>
          {loading === "failed" && !preview && <div className="flex flex-wrap items-center gap-3"><p role="alert" className="text-sm text-destructive">{t("orderReceipt.dialog.loadFailed")}</p>
            <Button type="button" variant="outline" onClick={() => void loadPreview(type)}>{t("orderReceipt.retry")}</Button></div>}
          {preview && <>
            <ul className="divide-y">{preview.lines.map((line, index) => <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
              <span className="min-w-0 flex-1">{line.description}</span>
              <span className="text-sm text-muted-foreground tabular-nums">{t("orderReceipt.dialog.lineQuantity", { quantity: line.quantity, price: money(line.unitPrice) })}</span>
              <span className="tabular-nums">{money(line.total)}</span>
            </li>)}</ul>
            <dl className="grid gap-1 text-sm">
              <div className="flex justify-between"><dt>{t("orderReceipt.dialog.taxable")}</dt><dd className="tabular-nums">{money(preview.totals.taxable)}</dd></div>
              <div className="flex justify-between"><dt>{t("orderReceipt.dialog.tax")}</dt><dd className="tabular-nums">{money(preview.totals.tax)}</dd></div>
              <div className="flex justify-between font-semibold"><dt>{t("orderReceipt.dialog.total")}</dt><dd className="tabular-nums">{money(preview.totals.total)}</dd></div>
            </dl>
            <p className="text-sm text-muted-foreground">{t("orderReceipt.dialog.series", { series: preview.series })}</p>
            <p className="text-sm text-muted-foreground">{t("orderReceipt.dialog.issueDate", { date: dateText(preview.issueDate) })}</p>
          </>}
        </section>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t p-4 sm:p-6">
        <Button type="button" variant="outline" className="min-h-touch" disabled={sending} onClick={onCancel}>{t("orderReceipt.dialog.cancel")}</Button>
        <Button type="button" className="min-h-touch" disabled={!preview} aria-busy={sending || undefined} aria-disabled={sending || undefined} onClick={() => void issue()}>
          {t(sending ? "orderReceipt.dialog.issuing" : type === "consumer" ? "orderReceipt.dialog.issueConsumer" : "orderReceipt.dialog.issueBusiness")}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
