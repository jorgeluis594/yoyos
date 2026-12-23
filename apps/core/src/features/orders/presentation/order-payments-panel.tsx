import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useNavigation, useRevalidator, useSubmit } from "react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ChevronDown, Ellipsis } from "lucide-react";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { subtract, type Money } from "@shared/money";
import { offersPartialStockDeduction } from "@shared/orders-payment";
import { walletProviderLabel } from "@shared/wallet-providers";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@core/app/components/ui/dropdown-menu";
import { DescriptionDetails, DescriptionItem, DescriptionList, DescriptionTerm } from "@core/app/components/ui/description-list";
import { cn } from "@core/app/lib/utils";
import { StateLabel } from "@core/src/features/orders/presentation/order-view-saved";
import { paymentErrorText, type PaymentDecisionResult } from "@core/src/features/orders/presentation/payment-decision-form";
import { paymentAmountMessage } from "@core/src/features/orders/presentation/payment-amount-text";
import { PaymentFields, type PaymentDraft } from "@core/src/features/orders/presentation/payment-fields";
import { VoidPaymentDialog } from "@core/src/features/orders/presentation/void-payment-dialog";
import { PaymentMethodsUnavailable } from "@core/src/features/orders/presentation/payment-method-select";
import { choiceKey, choiceOptions, type PaymentChoiceFields, type PaymentMethodsState } from "@core/src/features/orders/presentation/payment-methods-state";
import { paymentDate, paymentRowId, visibleAmountMismatch, walletReading, walletWhen, type PaymentFormat } from "@core/src/features/orders/presentation/payment-row";
import { AmountMismatchNotice } from "@core/src/features/orders/presentation/amount-mismatch-notice";
import { ConfirmedByWallet, WalletCandidates } from "@core/src/features/orders/presentation/wallet-candidates";
import type { WalletPickOutcome } from "@core/src/features/orders/presentation/wallet-match-client";
import { PaymentDialog, type PaymentDialogKind } from "@core/src/features/orders/presentation/receipt-dialog";
import { draftPaymentChecks, type DraftPaymentCheck, type Estimate, type OrderExtraFee, type PaymentRow } from "@core/src/features/orders/presentation/order-view-state";
import { PaidAtDestinationMark } from "@core/app/components/paid-at-destination";
import { FreeDeliveryPrice } from "@core/app/components/free-delivery-price";
import { paymentRecordedKey } from "@core/src/features/orders/presentation/stock-due";

type Order = OrderAggregateResponse;
type Payment = Order["payments"][number];
type RowAction = "viewReceipt" | "approve" | "reject" | "void";
type Totals = Pick<Estimate, "total" | "paid" | "balance" | "excess">;

export const draftPaymentRowId = (paymentId: string) => `payment-draft-${paymentId}`;

/** Only a pending report of an open order can be reviewed; only a confirmed payment can be voided, also on a cancelled order. */
function rowActions(payment: Pick<Payment, "status">, order: Pick<Order, "cancelled">) {
  const reviewable = payment.status === "reported" && !order.cancelled;
  return { reject: reviewable, approve: reviewable, void: payment.status === "confirmed" };
}

type Common = Readonly<{
  format: PaymentFormat;
  /** Payments need at least one product: without it the card only says so. */
  hasProducts: boolean;
  /** A save, a payment action or a fulfillment action is in flight or in doubt. */
  busy?: boolean;
  /** The company's «Medio de pago» list, and where its methods are configured. */
  paymentMethods: PaymentMethodsState;
  /** `null` for a person who cannot configure the methods. */
  paymentSettingsHref: string | null;
  discountRow?: OrderDiscountRow;
}>;
/** The money rows of «Pago»: the saved order's, or the estimate while products or delivery have unsaved changes. */
export type PaymentTotals = Readonly<{ subtotal: Money; delivery: Money; total: Money; excess: Money; units: number;
  /** The delivery fee the buyer pays the courier at destination: shown with its icon, never part of the total. */
  destinationFee?: Money | null;
  destinationUnpriced?: boolean;
  /** The extra fee of the delivery, in its own row; shown with its mark when it is paid at destination. */
  extraFee?: OrderExtraFee | null;
  discount?: Money;
  freeDelivery?: Estimate["freeDelivery"] }>;
/** The order discount's mark and its action, under «Subtotal»; `onEdit` is `null` while the products cannot change. */
export type OrderDiscountRow = Readonly<{ mark: string | null; onEdit: (() => void) | null }>;
type SavedProps = Readonly<{
  mode: "saved"; order: Order; receiptUrls: Record<string, string>; manualPaymentId: string; voidResult: PaymentDecisionResult | undefined;
  /** Edits of products, customer or delivery not saved yet: they block the actions that need the saved balance. */
  unsavedChanges: boolean;
  /** The totals to show; while `estimated`, the note says the final total is computed on save. */
  totals: PaymentTotals; estimated: boolean;
  /** The name each confirmed or voided payment copied from its method, by payment id; a payment without one shows today's label. */
  paymentNames?: Readonly<Record<string, string>>;
  /** False for a person who cannot void: the note says who can. */
  canVoid?: boolean;
}>;
type NewProps = Readonly<{
  mode: "new"; payments: readonly PaymentRow[]; onChange: (payments: readonly PaymentRow[]) => void; estimate: Estimate;
  /** The units of the products, for the subtotal row. */
  units: number;
  newPaymentId: () => string; invalidPaymentIds?: readonly string[];
}>;
export type PaymentsPanelProps = Common & (SavedProps | NewProps);

/** The choice a draft row holds. */
function rowChoice(row: PaymentRow): PaymentChoiceFields {
  return row.paymentMethodId !== undefined ? { paymentMethodId: row.paymentMethodId } : { method: row.method, ...row.walletProvider ? { walletProvider: row.walletProvider } : {} };
}

function methodLabel(t: TFunction, row: Pick<PaymentRow, "method" | "walletProvider">) {
  return row.walletProvider ? walletProviderLabel(row.walletProvider) : t(row.method === "digital_wallet" ? "orders.wallet" : "orders.bankTransfer");
}

/** The money rows of «Pago»: subtotal, delivery and total, the excess, and the note while the total is an estimate. */
function TotalsRows({ totals, estimated, format, discountRow }: { totals: PaymentTotals; estimated: boolean; format: PaymentFormat; discountRow?: OrderDiscountRow }) {
  const { t } = useTranslation();
  const row = (text: string, amount: Money, strong = false) => <DescriptionItem className={cn(strong && "text-base font-semibold")}>
    <DescriptionTerm className={cn(strong && "text-foreground")}>{text}</DescriptionTerm><DescriptionDetails>{format.amount(amount)}</DescriptionDetails></DescriptionItem>;
  return <div className="grid gap-1 border-t pt-3.5">
    <DescriptionList className="gap-1.5">
      {row(t("orderSaved.payment.subtotal", { count: totals.units }), totals.subtotal)}
      {discountRow?.mark ? <DescriptionItem><DescriptionTerm>{t("orderDiscounts.totals.row")}
        <span className="block text-xs break-words">{discountRow.mark}</span>
        {discountRow.onEdit && <Button type="button" variant="link" size="inline" className="max-md:min-h-touch" onClick={discountRow.onEdit}>{t("orderDiscounts.totals.edit")}</Button>}</DescriptionTerm>
        <DescriptionDetails>{totals.discount ? `−${format.amount(totals.discount)}` : null}</DescriptionDetails></DescriptionItem>
        : discountRow?.onEdit && <DescriptionItem><DescriptionTerm><Button type="button" variant="link" size="inline" className="max-md:min-h-touch" onClick={discountRow.onEdit}>{t("orderDiscounts.totals.add")}</Button></DescriptionTerm></DescriptionItem>}
      {totals.freeDelivery && <DescriptionItem><DescriptionTerm>{t("orderView.products.delivery")}<span className="block text-xs">{t("orderDiscounts.totals.freeDelivery", { minimum: format.amount(totals.freeDelivery.terms.minimum) })}</span></DescriptionTerm>
        <DescriptionDetails><FreeDeliveryPrice cost={totals.freeDelivery.cost} className="justify-end" /></DescriptionDetails></DescriptionItem>}
      {totals.delivery.amount > 0 && row(t("orderView.products.delivery"), totals.delivery)}
      {totals.destinationUnpriced && <DescriptionItem><DescriptionTerm>{t("orderView.products.delivery")}</DescriptionTerm><DescriptionDetails>{t("paidAtDestination.unpriced")}</DescriptionDetails></DescriptionItem>}
      {totals.destinationFee && <DescriptionItem><DescriptionTerm>{t("orderView.products.delivery")}<PaidAtDestinationMark layout="underLabel" /></DescriptionTerm><DescriptionDetails>{format.amount(totals.destinationFee)}</DescriptionDetails></DescriptionItem>}
      {totals.extraFee && <DescriptionItem><DescriptionTerm>{totals.extraFee.name}{totals.extraFee.payment === "at_destination" && <PaidAtDestinationMark layout="underLabel" />}</DescriptionTerm><DescriptionDetails>{format.amount(totals.extraFee.amount)}</DescriptionDetails></DescriptionItem>}
      {row(t("orderView.products.total"), totals.total, true)}
    </DescriptionList>
    {totals.excess.amount > 0 && <p className="text-sm">{t("orderView.products.excess", { amount: format.amount(totals.excess) })}</p>}
    {estimated && <p className="text-sm text-muted-foreground">{t("orderView.products.estimate")}</p>}
  </div>;
}

export function OrderPaymentsPanel(props: PaymentsPanelProps) {
  return props.mode === "saved" ? <SavedPanel {...props} /> : <NewPanel {...props} />;
}

// ---------------------------------------------------------------------------------------------------------------------
// New sale: draft rows

/** Balance for a draft row: the total minus the other rows, so the partial stock box follows what this row would leave. */
function balanceWithout(totals: Totals, typedRow: Money | null): Money {
  const others = typedRow ? subtract(typedRow)(totals.paid) : { success: true as const, data: totals.paid };
  const left = others.success ? subtract(others.data)(totals.total) : null;
  return left?.success && left.data.amount > 0 ? left.data : left?.success ? { amount: 0, currency: totals.total.currency } : totals.balance;
}

/** Whether the partial stock box shows for a draft row: only when the row leaves a balance. */
function offersStockBox(totals: Totals, typedRow: Money | null) {
  return offersPartialStockDeduction({ stockDeducted: false, balanceDue: balanceWithout(totals, typedRow) }, typedRow);
}

function DraftRow({ row, index, totals, check, methods, invalid, autoFocus, busy, onChange, onRemove }: { row: PaymentRow; index: number; totals: Totals; check: DraftPaymentCheck | undefined; methods: PaymentMethodsState; invalid: boolean; autoFocus: boolean; busy: boolean;
  onChange: (row: PaymentRow) => void; onRemove: () => void }) {
  const { t, i18n } = useTranslation();
  // The limit is what the rows above leave to collect, not the whole balance: the same wording whichever row went over.
  // A cleared prefilled amount is not announced as an error until a save attempt marks it: the other fields of the screen behave the same.
  const error = check?.problem && !(check.problem === "empty" && !invalid) ? paymentAmountMessage(t, i18n.language, check.problem, check.left, "sale") : null;
  const stockBox = offersStockBox(totals, check?.amount ?? null);
  const choice = rowChoice(row);
  const value: PaymentDraft = { amount: row.amount, choice, deductStockIfPartial: row.deductStockIfPartial && stockBox };
  const label = choiceOptions(methods, t("orders.bankTransfer"))?.find(option => option.key === choiceKey(choice))?.label ?? "";
  return <li id={draftPaymentRowId(row.paymentId)} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-start">
    <PaymentFields value={value} methods={methods} showStockBox={stockBox} autoFocusAmount={autoFocus} invalid={invalid} error={error}
      onChange={next => onChange({ paymentId: row.paymentId, amount: next.amount, deductStockIfPartial: next.deductStockIfPartial, ...next.choice ?? choice })} />
    <Button type="button" variant="outline" className="min-h-touch self-end sm:col-start-3 sm:row-start-1 md:min-h-control" disabled={busy} aria-label={`${t("orderView.payments.remove")} ${index + 1}: ${label}`}
      onClick={onRemove}>{t("orderView.payments.remove")}</Button>
  </li>;
}

function NewPanel({ payments, onChange, estimate, units, newPaymentId, invalidPaymentIds = [], hasProducts, busy = false, format, paymentMethods, paymentSettingsHref, discountRow }: Common & NewProps) {
  const { t } = useTranslation();
  const [lastAdded, setLastAdded] = useState<string | null>(null);
  const removed = useRef(false);
  const content = useRef<HTMLDivElement>(null);
  const canAdd = hasProducts && estimate.balance.amount > 0;
  const checks = useMemo(() => draftPaymentChecks(payments, estimate.total), [payments, estimate.total]);
  // A removed row takes the focus with it: it goes back to **Registrar pago**.
  useEffect(() => {
    if (!removed.current) return;
    removed.current = false;
    const button = content.current?.querySelector<HTMLElement>("#payment-actions:not(:disabled)");
    if (button) return button.focus();
    const title = document.getElementById("order-payments-title");
    title?.setAttribute("tabindex", "-1");
    title?.focus();
  }, [payments]);
  // A hidden partial stock box never keeps a ticked flag: the request would make the order due on a payment the seller did not choose.
  useEffect(() => {
    const stockBoxOf = (row: PaymentRow) => offersStockBox(estimate, checks.get(row.paymentId)?.amount ?? null);
    if (!payments.some(row => row.deductStockIfPartial && !stockBoxOf(row))) return;
    onChange(payments.map(row => row.deductStockIfPartial && !stockBoxOf(row) ? { ...row, deductStockIfPartial: false } : row));
  }, [payments, estimate, checks, onChange]);
  const add = (choice: PaymentChoiceFields) => {
    const row: PaymentRow = { paymentId: newPaymentId(), amount: estimate.balance.amount.toFixed(2), deductStockIfPartial: false, ...choice };
    setLastAdded(row.paymentId);
    onChange([...payments, row]);
  };
  // The label of a saved order's «Pago», read from what the seller typed: what is missing, or paid.
  const label = !hasProducts ? null : estimate.balance.amount > 0 ? { text: t("orderSaved.payment.due", { amount: format.amount(estimate.balance) }), tone: "warning" as const }
    : { text: t("orderView.payments.paid"), tone: "done" as const };
  return <Card id="order-payments" role="region" aria-labelledby="order-payments-title" tabIndex={-1} className="min-w-0 outline-none">
    <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
      <CardTitle id="order-payments-title">{t("orderSaved.payment.title")}</CardTitle>
      {label && <StateLabel label={label} />}
    </CardHeader>
    <CardContent ref={content} className="flex flex-col gap-4">
      {hasProducts ? <TotalsRows totals={{ ...estimate, units }} estimated format={format} discountRow={discountRow} />
        : payments.length === 0 && <p className="border-t pt-3.5 text-sm text-muted-foreground">{t("orderView.payments.needProducts")}</p>}
      {payments.length > 0 && <ul className="flex flex-col gap-3 border-t pt-3.5">{payments.map((row, index) => <DraftRow key={row.paymentId} row={row} index={index} totals={estimate} check={checks.get(row.paymentId)} methods={paymentMethods} busy={busy}
        invalid={invalidPaymentIds.includes(row.paymentId)} autoFocus={row.paymentId === lastAdded}
        onChange={next => onChange(payments.map(item => item.paymentId === row.paymentId ? next : item))}
        onRemove={() => { removed.current = true; onChange(payments.filter(item => item.paymentId !== row.paymentId)); }} />)}</ul>}
      {canAdd && <div className="flex flex-wrap items-center justify-end gap-3 border-t pt-3.5">
        {paymentMethods.kind === "unavailable" && <PaymentMethodsUnavailable retry={paymentMethods.retry} />}
        <RegisterPayment methods={paymentMethods} settingsHref={paymentSettingsHref} blockedNote={null} disabled={busy} onPick={add} />
      </div>}
    </CardContent>
  </Card>;
}

// ---------------------------------------------------------------------------------------------------------------------
// Saved order: payments are recorded at once

/** A notice about an unknown answer belongs to the order it was raised on: the reloaded order says the real state, so the notice goes. */
type WalletNotice = Readonly<{ tone: "success" | "error" | "info"; text: string; order?: Order }>;
type OpenDialog = Readonly<{ kind: PaymentDialogKind; paymentId: string; choice?: PaymentChoiceFields }>;

/** «Pago»'s label: what is missing, a report to review, or paid; none on a cancelled order. */
function paymentLabel(order: Order, reviewPending: boolean, t: TFunction, format: PaymentFormat) {
  if (order.cancelled) return null;
  if (reviewPending) return { text: t("orderView.payments.review"), tone: "info" as const };
  if (order.balanceDue.amount > 0) return { text: t("orderSaved.payment.due", { amount: format.amount(order.balanceDue) }), tone: "warning" as const };
  return { text: t("orderView.payments.paid"), tone: "done" as const };
}

/** **Registrar pago** ▾: one item per method, or the catalog with the settings link while the loaded list is empty. Disabled while the list loads or cannot be read; blocked by unsaved changes, it only says why. */
function RegisterPayment({ methods, settingsHref, blockedNote, disabled, onPick }: { methods: PaymentMethodsState; settingsHref: string | null; blockedNote: string | null; disabled: boolean; onPick: (choice: PaymentChoiceFields, element: HTMLElement) => void }) {
  const { t } = useTranslation();
  const noteId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const options = choiceOptions(methods, t("orders.bankTransfer"));
  const label = <>{methods.kind === "loading" ? t("paymentChoice.loading") : t("orderSaved.payment.register")}{methods.kind !== "loading" && <ChevronDown aria-hidden="true" />}</>;
  if (blockedNote !== null) return <>
    <Button type="button" variant="outline" aria-disabled aria-describedby={noteId} disabled={disabled} className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 max-sm:flex-1">{label}</Button>
    <p id={noteId} className="sr-only">{blockedNote}</p>
  </>;
  if (options === null) return <Button type="button" variant="outline" disabled className="max-sm:flex-1">{label}</Button>;
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button ref={trigger} id="payment-actions" type="button" variant="outline" disabled={disabled} className="max-sm:flex-1">{label}</Button></DropdownMenuTrigger>
    <DropdownMenuContent>
      {options.map(option => <DropdownMenuItem key={option.key} onSelect={() => { if (trigger.current) onPick(option.fields, trigger.current); }}>{option.label}</DropdownMenuItem>)}
      {methods.kind === "ready" && methods.methods.length === 0 && (settingsHref === null ? <DropdownMenuItem disabled>{t("sectionRefused.askAdministrator")}</DropdownMenuItem>
        : <DropdownMenuItem asChild><Link to={settingsHref}>{t("orderView.payments.configure")}</Link></DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}

function SavedPanel({ order, receiptUrls, manualPaymentId, voidResult, unsavedChanges, hasProducts, busy = false, format, paymentMethods, paymentSettingsHref, totals: shown, estimated, paymentNames = {}, canVoid = true, discountRow }: Common & SavedProps) {
  const { t, i18n } = useTranslation();
  const navigation = useNavigation();
  const submit = useSubmit();
  const revalidator = useRevalidator();
  const idle = navigation.state === "idle" && !busy;
  // The payment whose void waits for the seller's confirmation.
  const [voiding, setVoiding] = useState<Payment | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [saved, setSaved] = useState<"orders.paymentSaved" | ReturnType<typeof paymentRecordedKey> | null>(null);
  // A void answer belongs to the moment it arrived: opening a dialog dismisses it so it never sits next to a later result.
  const [dismissedVoid, setDismissedVoid] = useState<unknown>(null);
  const visibleVoid = voidResult !== dismissedVoid ? voidResult : undefined;
  const pendingFocus = useRef<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const decided = useRef(false);
  // The payment a pick confirmed: like a decision of the dialog, it takes the focus once the reloaded order shows its row.
  const [picked, setPicked] = useState<string | null>(null);
  const [walletNotice, setWalletNotice] = useState<WalletNotice | null>(null);
  const [uncertain, setUncertain] = useState<{ paymentId: string; order: Order } | null>(null);
  // The order seen when the decision was sent: a lost answer blocks its row only until the panel shows a newer order.
  const submitted = useRef<{ paymentId: string; order: Order } | null>(null);
  const approveNoteId = useId();
  const paidNoteId = useId();
  const blockedNote = unsavedChanges ? t("orderView.status.saveFirst") : null;
  const history = [...order.payments].sort((a, b) => paymentDate(b).localeCompare(paymentDate(a)));
  const reviewPending = !order.cancelled && order.payments.some(payment => payment.status === "reported");
  const canAdd = !order.cancelled && hasProducts && order.balanceDue.amount > 0;
  // A report on an order with nothing left to collect cannot be approved, only rejected: the row says so.
  const paidAlready = order.balanceDue.amount === 0;
  // A dialog closed without deciding returns focus to the button that opened it; a decided one leaves it to the row focus above.
  const returnFocus = (event: Event) => { event.preventDefault(); if (!decided.current) opener.current?.focus(); };
  const open = (kind: PaymentDialogKind, paymentId: string, element: HTMLElement, choice?: PaymentChoiceFields) => {
    opener.current = element; decided.current = false; setSaved(null); setWalletNotice(null); setDismissedVoid(voidResult); setDialog({ kind, paymentId, choice });
  };
  useEffect(() => {
    if (picked === null) return;
    decided.current = true; pendingFocus.current = picked;
  }, [picked]);
  // The decided row may only exist after the order reloads, so the focus waits for the next render that finds it.
  useEffect(() => {
    if (!pendingFocus.current) return;
    const row = document.getElementById(paymentRowId(pendingFocus.current));
    if (!row) return;
    row.focus(); pendingFocus.current = null;
  }, [dialog, voiding, order.payments]);
  // Every answer of **Es este pago** is said in the card (or the open dialog); the order reloads whenever its state may have changed.
  const onWalletOutcome = (paymentId: string, outcome: WalletPickOutcome) => {
    const say = (tone: WalletNotice["tone"], text: string, raisedOn?: Order) => setWalletNotice({ tone, text, order: raisedOn });
    setSaved(null);
    switch (outcome.kind) {
      case "confirmed":
        setDialog(null); setPicked(paymentId);
        say("success", t(paymentRecordedKey(outcome.order) === "orders.paymentRecordedWaiting" ? "orders.paymentRecordedWaiting" : "orders.walletPickConfirmed"));
        void revalidator.revalidate();
        return;
      case "unavailable": return say("error", t("orders.walletUnavailable"));
      case "reviewed": say("error", t("orders.paymentAlreadyReviewed")); void revalidator.revalidate(); return;
      case "refused": say("error", paymentErrorText(t, i18n.language, outcome.code, outcome.balanceDue)); void revalidator.revalidate(); return;
      case "not_sent": return say("error", t("orders.walletNotSent"));
      case "no_answer": say("info", t("orders.walletNoAnswer"), order); setUncertain({ paymentId, order }); void revalidator.revalidate(); return;
    }
  };
  const noticeAlert = walletNotice && (walletNotice.order === undefined || walletNotice.order === order) && <Alert variant={walletNotice.tone === "error" ? "destructive" : walletNotice.tone === "success" ? "success" : "default"}>
    <AlertDescription role={walletNotice.tone === "error" ? "alert" : "status"}>{walletNotice.text}</AlertDescription></Alert>;
  const candidatesFor = (payment: Payment) => <WalletCandidates orderId={order.id} paymentId={payment.id} total={order.total} format={format} disabled={rowBlocked(payment.id)}
    onOutcome={outcome => onWalletOutcome(payment.id, outcome)} />;
  const dialogPayment = dialog ? order.payments.find(payment => payment.id === dialog.paymentId) ?? null : null;
  function rowBlocked(paymentId: string) { return !idle || (uncertain !== null && uncertain.paymentId === paymentId && uncertain.order === order); }
  const label = paymentLabel(order, reviewPending, t, format);
  // Row buttons are small with a fine pointer on a wide window and keep the touch size elsewhere.
  const small = "md:pointer-fine:h-8 md:pointer-fine:min-h-0!";
  return <Card id="order-payments" role="region" aria-labelledby="order-payments-title" tabIndex={-1} className="min-w-0 outline-none">
    <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
      <CardTitle id="order-payments-title">{t("orderSaved.payment.title")}</CardTitle>
      {label && <StateLabel label={label} />}
    </CardHeader>
    <CardContent className="flex flex-col gap-4">
      <TotalsRows totals={shown} estimated={estimated} format={format} discountRow={discountRow} />
      {visibleVoid?.error && <Alert variant="destructive"><AlertDescription>{paymentErrorText(t, i18n.language, visibleVoid.error, visibleVoid.balanceDue)}</AlertDescription></Alert>}
      {!dialog && noticeAlert}
      {((saved && !visibleVoid?.error) || visibleVoid?.success) && <Alert variant="success"><AlertDescription role="status">{t(visibleVoid?.success ? "orders.paymentSaved" : saved ?? "orders.paymentSaved")}</AlertDescription></Alert>}
      {history.length > 0 && <ul className="flex flex-col gap-3 border-t pt-3.5">{history.map(payment => {
        const when = format.date(paymentDate(payment));
        const actions = rowActions(payment, order);
        const receipt = receiptUrls[payment.id];
        const blocked = rowBlocked(payment.id);
        const name = (action: RowAction) => t(`orders.paymentActions.${action}`, { date: when });
        const method = paymentNames[payment.id] ?? (payment.method ? methodLabel(t, { method: payment.method, walletProvider: payment.walletProvider ?? undefined }) : null);
        const title = payment.status === "reported" ? t("orderSaved.payment.reported")
          : payment.status === "rejected" ? t("orders.paymentRowRejected", { date: when }) : method ?? t("orders.paymentRowConfirmed", { date: when });
        const reading = walletReading(payment);
        const mismatch = !order.cancelled ? visibleAmountMismatch(payment, order.total) : null;
        const detail = payment.status === "reported" ? t("orderSaved.payment.reportedBy", { date: when })
          : payment.status === "voided" ? t("orderSaved.payment.voided")
          : payment.status === "confirmed" && !reading ? when : null;
        const amount = payment.status === "confirmed" || payment.status === "voided" ? payment.amount : null;
        return <li key={payment.id} id={paymentRowId(payment.id)} tabIndex={-1} className="grid gap-2 outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto_auto] max-sm:items-start">
            <div className="flex min-w-0 flex-1 flex-col text-sm">
              <p className="font-medium">{title}</p>
              {detail && <p className="text-muted-foreground">{detail}</p>}
              {payment.status === "confirmed" && reading && <ConfirmedByWallet reading={reading} when={walletWhen(reading.occurredAt, i18n.language, new Date(), format, time => t("orders.walletToday", { time }))} />}
              {payment.status === "rejected" && payment.data.reason && <p className="break-words text-muted-foreground">{t("orderView.payments.rejectedReason", { reason: payment.data.reason })}</p>}
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2 empty:hidden max-sm:col-span-3 max-sm:row-start-2 max-sm:ml-0">
              {receipt && <Button type="button" variant="link" className={cn("h-auto px-0", small)} aria-label={name("viewReceipt")} onClick={event => open("receipt", payment.id, event.currentTarget)}>{t("orderView.payments.viewReceipt")}</Button>}
              {actions.reject && <Button type="button" variant="outline" className={cn("text-destructive", small)} aria-label={name("reject")} disabled={blocked}
                onClick={event => open("reject", payment.id, event.currentTarget)}>{t("orderView.payments.reject")}</Button>}
              {actions.approve && <Button type="button" className={cn("aria-disabled:cursor-not-allowed aria-disabled:opacity-50", small)} aria-label={name("approve")} disabled={blocked}
                aria-disabled={blockedNote || paidAlready ? true : undefined} aria-describedby={paidAlready ? paidNoteId : blockedNote ? approveNoteId : undefined}
                onClick={event => { if (!blockedNote && !paidAlready) open("approve", payment.id, event.currentTarget); }}>{t("orderView.payments.approve")}</Button>}
            </div>
            {amount && <span className={cn("min-w-22 text-right text-sm font-semibold tabular-nums max-sm:col-start-2 max-sm:row-start-1 max-sm:min-w-0", payment.status === "voided" && "text-muted-foreground line-through")}>{format.amount(amount)}</span>}
            {actions.void && canVoid && <DropdownMenu>
              <DropdownMenuTrigger asChild><Button id={`payment-more-${payment.id}`} type="button" variant="ghost" size="icon-sm" aria-label={t("orderSaved.payment.rowMenu", { date: when })} disabled={!idle}
                className={cn("text-muted-foreground max-sm:col-start-3 max-sm:row-start-1 max-sm:-my-2", "md:pointer-fine:min-h-0! md:pointer-fine:min-w-0!")}><Ellipsis aria-hidden="true" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem variant="destructive" onSelect={() => { opener.current = document.getElementById(`payment-more-${payment.id}`); decided.current = false; setDismissedVoid(voidResult); setVoiding(payment); }}>
                  {t("orderView.payments.void")}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>}
          </div>
          {mismatch && <AmountMismatchNotice notice={mismatch} total={order.total} format={format} />}
          {actions.approve && candidatesFor(payment)}
        </li>;
      })}</ul>}
      {!canVoid && history.some(payment => rowActions(payment, order).void) && <p className="text-sm text-muted-foreground">{t("orderView.payments.voidByAdministrator")}</p>}
      {paidAlready && history.some(payment => rowActions(payment, order).approve) && <p id={paidNoteId} className="text-sm text-muted-foreground">{t("orders.paymentPaidAlready")}</p>}
      {blockedNote && history.some(payment => rowActions(payment, order).approve) && <p id={approveNoteId} className="sr-only">{blockedNote}</p>}
      {canAdd && <div className="flex flex-wrap items-center justify-end gap-3 border-t pt-3.5">
        {paymentMethods.kind === "unavailable" && <PaymentMethodsUnavailable retry={paymentMethods.retry} />}
        <RegisterPayment methods={paymentMethods} settingsHref={paymentSettingsHref} blockedNote={blockedNote} disabled={!idle}
          onPick={(choice, element) => open("register", manualPaymentId, element, choice)} />
      </div>}
    </CardContent>
    {voiding && voiding.amount && <VoidPaymentDialog amount={voiding.amount} orderNumber={order.number} buyerName={order.buyer?.name?.trim() || null}
      onKeep={() => setVoiding(null)} onCloseAutoFocus={returnFocus}
      onVoid={() => { if (!idle) return; decided.current = true; pendingFocus.current = voiding.id; setVoiding(null); submit({ operation: "void", paymentId: voiding.id }, { method: "post" }); }} />}
    {dialog && <PaymentDialog key={`${dialog.kind}-${dialog.paymentId}`} kind={dialog.kind} paymentId={dialog.paymentId} payment={dialogPayment} order={order}
      receiptUrl={receiptUrls[dialog.paymentId] ?? null} format={format} methods={paymentMethods} initialChoice={dialog.choice} approveBlockedNote={blockedNote ?? undefined}
      onClose={() => setDialog(null)} onSubmitted={paymentId => { submitted.current = { paymentId, order }; }}
      onUncertain={paymentId => setUncertain(submitted.current?.paymentId === paymentId ? submitted.current : null)}
      onDone={(paymentId, result) => { decided.current = true; pendingFocus.current = paymentId; setDialog(null); setSaved(result.recorded && result.order ? paymentRecordedKey(result.order) : "orders.paymentSaved"); }}
      onCloseAutoFocus={returnFocus}
      walletCandidates={dialogPayment ? candidatesFor(dialogPayment) : undefined} walletNotice={noticeAlert || undefined} />}
  </Card>;
}
