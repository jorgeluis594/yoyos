import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRevalidator } from "react-router";
import { useTranslation } from "react-i18next";
import { buyerPaymentViewSchema, reportPaymentResponseSchema, type BuyerPaymentView } from "@shared/contracts/orders";
import { imageResponseSchema } from "@shared/contracts/images";
import { formatCurrency } from "@core/app/format-currency";
import { Button } from "@core/app/components/ui/button";
import { amountRows, type AmountRows as AmountRowsData, type CheckoutScreen } from "@core/src/features/orders/presentation/buyer-checkout-screen";
import { Upload, X } from "lucide-react";
import { DestinationFeeSentence, type DestinationDelivery, type DestinationExtraFee } from "@core/app/components/paid-at-destination";

const card = "rounded-lg border bg-card p-4 sm:p-5";
const sectionTitle = "text-base font-semibold sm:text-lg";
const fileSize = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

type Money = BuyerPaymentView["total"];
type PaymentScreen = Extract<CheckoutScreen, { kind: "payment" | "paid" | "payment_unavailable" }>;

const row = "flex items-center justify-between gap-3";
const lastRow = (label: string, amount: string) => <div data-store-part="total" className={`${row} border-t pt-2`}><dt data-store-part="total-label" className="font-medium">{label}</dt><dd data-store-part="total-amount" className="text-lg font-semibold tabular-nums">{amount}</dd></div>;
const plainRow = (label: string, amount: string, amountClass = "") => <div className={row}><dt className="text-muted-foreground">{label}</dt><dd className={`tabular-nums ${amountClass}`}>{amount}</dd></div>;
/** The pending balance stands out by weight only: same size as the rows above it, so it never reads as a second order total. */
const balanceRow = (label: string, amount: string) => <div data-testid="balance-due" className={`${row} mt-1 border-t border-foreground/80 pt-2 font-semibold`}><dt>{label}</dt><dd className="tabular-nums">{amount}</dd></div>;

function AmountRows({ rows, money }: Readonly<{ rows: AmountRowsData; money: (value: Money) => string }>) {
  const { t } = useTranslation();
  if (rows.kind === "none") return null;
  return <dl className="flex flex-col gap-1 text-sm">{rows.kind === "single"
    ? lastRow(t(rows.label === "amountToPay" ? "buyerPaymentContent.amountToPay" : "buyerPaymentContent.total"), money(rows.amount))
    : <>{plainRow(t("buyerPaymentContent.total"), money(rows.total))}{plainRow(t("buyerPaymentContent.paidAmount"), money(rows.paid), "text-muted-foreground")}{balanceRow(t("buyerPaymentContent.balanceDue"), money(rows.balance))}</>}</dl>;
}

function Field({ label, children, className = "" }: Readonly<{ label: string; children: ReactNode; className?: string }>) {
  return <div className={`min-w-0 ${className}`}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-sm break-words">{children}</dd></div>;
}

/** `ORDER_CANCELLED` answers with this body (a 409): the order was cancelled while the buyer was paying. */
const orderCancelled = (body: unknown) => typeof body === "object" && body !== null && "code" in body && body.code === "ORDER_CANCELLED";

export function BuyerPaymentContent({ screen, onReportSettled, destinationDelivery = null, destinationExtraFee = null }: Readonly<{ screen: PaymentScreen; onReportSettled?: () => void;
  /** The delivery fee the buyer pays at destination, told once the order is paid. */
  destinationDelivery?: DestinationDelivery | null;
  /** The extra fee the buyer pays at destination, told with the delivery. */
  destinationExtraFee?: DestinationExtraFee | null }>) {
  const { view } = screen;
  const { t } = useTranslation();
  const revalidator = useRevalidator();
  const [methodId, setMethodId] = useState(view.methods[0]?.id);
  const [copied, setCopied] = useState("");
  const selected = view.methods.find(candidate => candidate.id === methodId) ?? view.methods[0];
  const [file, setFile] = useState<File | null>(null);
  const [imageId, setImageId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [recorded, setRecorded] = useState(false);
  const recordedMessage = useRef<HTMLParagraphElement>(null);
  const paymentId = useRef<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const money = (value: typeof view.total) => formatCurrency(value.amount, value.currency, "es-PE");
  const cardRows = amountRows(view, "amounts_card");
  useEffect(() => { if (recorded) recordedMessage.current?.focus(); }, [recorded]);

  async function copy(value: string, done: string) {
    try { await navigator.clipboard.writeText(value); setCopied(done); }
    catch { setCopied(t("buyerPaymentContent.copyFailed")); }
  }

  async function upload(selected: File) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(selected.type) || selected.size > 10 * 1024 * 1024) { setError(t("buyerPaymentContent.invalidImage")); return; }
    setUploading(true);
    setError("");
    const body = new FormData();
    body.append("file", selected);
    try {
      const response = await fetch(`/api/buyer/orders/${view.orderId}/images`, { method: "POST", body });
      const parsed = imageResponseSchema.safeParse(await response.json());
      if (!response.ok || !parsed.success) throw new Error("upload");
      setImageId(parsed.data.id);
    } catch {
      setError(t("buyerPaymentContent.uploadFailed"));
    } finally { setUploading(false); }
  }

  function removeFile() {
    setFile(null); setImageId(null); setError(""); paymentId.current = null;
    if (input.current) { input.current.value = ""; input.current.focus(); }
  }

  /** Revalidating sends a loader error to the route's error page, so the view is read first to show the product's own message. */
  async function readPayment(): Promise<"readable" | "cancelled" | "unreadable"> {
    try {
      const response = await fetch(`/api/buyer/orders/${view.orderId}/payment`);
      const body: unknown = await response.json();
      if (response.status === 409 && orderCancelled(body)) return "cancelled";
      return response.ok && buyerPaymentViewSchema.safeParse(body).success ? "readable" : "unreadable";
    } catch { return "unreadable"; }
  }

  async function settle() {
    await revalidator.revalidate();
    onReportSettled?.();
  }

  async function submit() {
    if (!imageId || submitting) return;
    paymentId.current ??= crypto.randomUUID();
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(`/api/buyer/orders/${view.orderId}/reports`, { method: "POST",
        headers: { "content-type": "application/json" }, body: JSON.stringify({ paymentId: paymentId.current, receiptImageId: imageId }) });
      const body: unknown = await response.json();
      if (response.status === 409 && orderCancelled(body)) { await settle(); return; }
      if (!response.ok || !reportPaymentResponseSchema.safeParse(body).success) throw new Error("report");
      // The answer is always «reported», even when the seller already rejected this payment: the state shown comes from the refreshed view.
      setFile(null); setImageId(null); paymentId.current = null;
      const refreshable = await readPayment();
      if (refreshable === "unreadable") { setRecorded(true); return; }
      await settle();
    } catch {
      setError(t("buyerPaymentContent.reportFailed"));
    } finally { setSubmitting(false); }
  }

  const copyButton = (value: string, label: string, text: string, done: string = t("buyerPaymentContent.copied", { label })) =>
    <Button size="sm" variant="ghost" className="h-7 px-2 text-[var(--link)]" onClick={() => void copy(value, done)}>{text}</Button>;

  return <div className="flex flex-col gap-4">
    {screen.kind !== "payment" && cardRows.kind !== "none" && <section data-store-part="card" aria-label={t("buyerPaymentContent.summary")} className={card}><AmountRows rows={cardRows} money={money} /></section>}
    {screen.kind === "payment_unavailable" ? <section data-store-part="card" role="status" className={card}><h2 data-store-part="section-title" className={sectionTitle}>{t(view.availability === "delivery_quote_pending" ? "buyerPaymentContent.quotePendingTitle" : "buyerPaymentContent.confirmTitle")}</h2><p className="mt-2 text-muted-foreground">{t(view.availability === "delivery_quote_pending" ? "buyerPaymentContent.quotePendingBody" : "buyerPaymentContent.contactStore")}</p></section> : screen.kind === "paid" ? <section data-store-part="card" className={card}><h2 id="checkout-paid-title" tabIndex={-1} data-store-part="section-title" className={sectionTitle}>{t("buyerPaymentContent.paidTitle")}</h2><p className="text-muted-foreground">{t("buyerPaymentContent.paidBody")}</p>{(destinationDelivery || destinationExtraFee) && <div className="mt-2 text-muted-foreground"><DestinationFeeSentence delivery={destinationDelivery} extraFee={destinationExtraFee} /></div>}</section> : <>
      <section data-store-part="card" className={`flex flex-col gap-3 ${card}`}><h2 data-store-part="section-title" className={sectionTitle}>{t("buyerPaymentContent.howToPay")}</h2>
        {view.methods.length === 0 ? <><p className="text-muted-foreground">{t("buyerPaymentContent.noSettings")}</p><AmountRows rows={amountRows(view, "payment_box")} money={money} /></> :
          <div className="flex flex-col gap-3">{view.methods.length > 1 && <fieldset className="flex flex-wrap gap-2"><legend className="sr-only">{t("buyerPaymentContent.paymentMethod")}</legend>{view.methods.map(option => <label key={option.id} data-store-part="payment-method" className="flex min-h-11 min-w-32 flex-1 cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm break-words has-[:checked]:border-primary has-[:checked]:bg-accent"><input type="radio" data-slot="radio-group-item" name="payment-method" value={option.id} checked={selected?.id === option.id} onChange={() => setMethodId(option.id)} className="accent-[var(--accent-strong,var(--primary))]" /><span className="min-w-0 break-words">{option.name}</span></label>)}</fieldset>}
          {selected && <article key={selected.id} data-store-part="payment-details" className="flex gap-3 rounded-md border p-3 sm:gap-4 sm:p-4">
            {selected.imageUrl && <a href={selected.imageUrl} target="_blank" rel="noreferrer" aria-label={t("buyerPaymentContent.openImage")} data-store-part="payment-image" className="block size-[8.5rem] shrink-0"><img src={selected.imageUrl} alt={t("buyerPaymentContent.instructions", { method: selected.name })} className="size-full rounded-md object-contain" /></a>}
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <h3 className="text-sm font-semibold break-words">{selected.name}</h3>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1">{selected.method === "digital_wallet" ? <><Field label={t("buyerPaymentContent.provider")}>{selected.provider}</Field><Field label={t("buyerPaymentContent.holder")}>{selected.holder}</Field>{selected.phone && <Field className="col-span-2" label={t("buyerPaymentContent.phone")}><span className="tabular-nums break-all">{selected.phone}</span> {copyButton(selected.phone, t("buyerPaymentContent.phone"), t("buyerPaymentContent.copyPhone"), t("buyerPaymentContent.phoneCopied"))}</Field>}</> : <><Field label={t("buyerPaymentContent.bank")}>{selected.bank}</Field><Field label={t("buyerPaymentContent.holder")}>{selected.holder}</Field><Field className="col-span-2" label={t("buyerPaymentContent.account")}><span className="tabular-nums break-all">{selected.accountNumber}</span> {copyButton(selected.accountNumber, t("buyerPaymentContent.account"), t("buyerPaymentContent.copyAccount"))}</Field>{selected.cci && <Field className="col-span-2" label="CCI"><span className="tabular-nums break-all">{selected.cci}</span> {copyButton(selected.cci, "CCI", t("buyerPaymentContent.copyCci"))}</Field>}</>}</dl>
              <AmountRows rows={amountRows(view, "payment_box")} money={money} />
            </div>
          </article>}</div>}
        {copied && <p role="status" className="text-sm text-muted-foreground">{copied}</p>}
      </section>
      {recorded ? <section data-store-part="card" className={`flex flex-col gap-3 ${card}`}><p ref={recordedMessage} tabIndex={-1} className="font-medium">{t("buyerPaymentContent.reportRecorded")}</p>
        <Button type="button" className="h-12 w-full text-base" onClick={() => window.location.reload()}>{t("buyerPaymentContent.reloadPage")}</Button></section>
        : view.methods.length > 0 && <section data-store-part="card" className={`flex flex-col gap-2 ${card}`}>
          {screen.kind === "payment" && screen.rejection && <div className="flex flex-col gap-1 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"><h2 id="checkout-rejected-title" tabIndex={-1} data-store-part="section-title" className="font-semibold">{t("buyerPaymentContent.rejectedTitle")}</h2>
            {screen.rejection.reason && <p>{t("buyerPaymentContent.rejectedReason", { reason: screen.rejection.reason })}</p>}<p className="text-muted-foreground">{t("buyerPaymentContent.rejectedBody")}</p></div>}
          <h2 data-store-part="section-title" className={sectionTitle}>{t("buyerPaymentContent.attachTitle")}</h2>
          <div className="flex flex-col gap-2 rounded-lg border border-dashed border-input bg-background p-3 focus-within:outline-2 focus-within:outline-ring sm:flex-row sm:items-center sm:justify-between">
            <label htmlFor="receipt" className="flex shrink-0 cursor-pointer items-center gap-3 text-sm font-medium"><Upload className="size-5 shrink-0 text-primary" aria-hidden="true" /><span className="flex min-w-0 flex-col"><span>{t("buyerPaymentContent.screenshot")}</span><span className="text-xs font-normal text-muted-foreground">{t("buyerPaymentContent.receiptHint")}</span></span>
              <input className="sr-only" id="receipt" ref={input} type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading || submitting} onChange={(event) => {
                const selected = event.target.files?.[0] ?? null;
                setFile(selected); setImageId(null); paymentId.current = null;
                if (selected) void upload(selected);
              }} /></label>
            {file && <div data-testid="receipt-file" className="flex min-w-0 items-center sm:max-w-[55%] gap-2 rounded-md border bg-card px-2 py-1 text-sm"><span className="min-w-0 flex-1 truncate">{file.name}</span><span className="shrink-0 text-xs text-muted-foreground">{fileSize(file.size)}</span>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={t("buyerPaymentContent.removeFile")} disabled={uploading || submitting} onClick={removeFile}><X aria-hidden="true" /></Button></div>}
          </div>
          <p className="text-sm text-muted-foreground">{t("buyerPaymentContent.attachBody")}</p>
          {uploading && <p role="status" className="text-sm text-muted-foreground">{t("buyerPaymentContent.uploading")}</p>}
          {file && !imageId && !uploading && <Button type="button" variant="outline" onClick={() => void upload(file)}>{t("buyerPaymentContent.retryUpload")}</Button>}
          {imageId && <p className="text-sm text-muted-foreground" role="status">{t("buyerPaymentContent.ready")}</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="button" className="h-12 w-full text-base" disabled={!imageId || uploading || submitting} onClick={() => void submit()}>{submitting ? t("buyerPaymentContent.sending") : t("buyerPaymentContent.paid")}</Button>
        </section>}
    </>}
    {view.payments.some((payment) => payment.receiptImageUrl) && <section className="flex flex-col gap-1"><h2 data-store-part="section-title" className={sectionTitle}>{t("buyerPaymentContent.sentReceipts")}</h2><ul className="flex flex-col gap-1 text-sm">{view.payments.filter((payment) => payment.receiptImageUrl).map((payment) => <li key={payment.id}><a className="text-[var(--link)] underline underline-offset-4" href={payment.receiptImageUrl!} target="_blank" rel="noreferrer">{t("buyerPaymentContent.viewScreenshot", { status: t(`buyerPaymentContent.status.${payment.status}`) })}</a>{payment.status === "rejected" && payment.rejectionReason && <p className="text-muted-foreground">{t("buyerPaymentContent.rejectedReason", { reason: payment.rejectionReason })}</p>}</li>)}</ul></section>}
  </div>;
}
