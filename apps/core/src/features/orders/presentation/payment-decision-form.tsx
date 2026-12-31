import { useState } from "react";
import type { FetcherWithComponents } from "react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { checkPaymentAmount, offersPartialStockDeduction } from "@shared/orders-payment";
import type { Money } from "@shared/money";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { formatCurrency } from "@core/app/format-currency";
import { paymentAmountMessage } from "@core/src/features/orders/presentation/payment-amount-text";
import { PaymentFields, type PaymentDraft } from "@core/src/features/orders/presentation/payment-fields";
import { choiceKey, choiceRequestFields, presetChoice, type PaymentChoiceFields, type PaymentMethodsState } from "@core/src/features/orders/presentation/payment-methods-state";
import type { WalletProvider } from "@shared/wallet-providers";

/** What the route action answers to a payment decision. A recorded payment carries the order it left, which chooses the success text. */
export type PaymentDecisionResult = Readonly<{ success: boolean; error: string | false; recorded?: boolean; order?: Pick<OrderAggregateResponse, "stockDue">;
  /** Sent with PAYMENT_EXCEEDS_BALANCE: what core still sees left to collect. */
  balanceDue?: Money }>;

export type DecisionKind = "approve" | "register" | "reject";

/** Text key of a failed payment decision. A conflicting decision means somebody reviewed that payment first. */
export function paymentErrorKey(error: string) {
  if (error === "ALREADY_REVIEWED") return "orders.paymentAlreadyReviewed" as const;
  if (error === "NO_RESPONSE" || error === "INTERNAL_ERROR" || error === "PERSISTENCE_UNAVAILABLE") return "orders.paymentUncertain" as const;
  if (error === "PAYMENT_EXCEEDS_BALANCE") return "orders.paymentExceedsBalance" as const;
  if (error === "PAYMENT_METHOD_NOT_FOUND") return "paymentChoice.notFound" as const;
  return "orders.paymentSaveError" as const;
}

/** The sentence of a failed payment decision; an over-balance refusal names the balance core sent. */
export function paymentErrorText(t: TFunction, language: string, error: string, balanceDue?: Money): string {
  const key = paymentErrorKey(error);
  return key === "orders.paymentExceedsBalance" && balanceDue ? paymentAmountMessage(t, language, "exceeds_balance", balanceDue) : key === "orders.paymentExceedsBalance" ? t("orders.paymentSaveError") : t(key);
}

/** The fetcher belongs to the dialog: the form unmounts as soon as the reload shows the payment decided, before it could report the answer. */
type FormProps = Readonly<{ kind: DecisionKind; paymentId: string; order: Pick<OrderAggregateResponse, "stockDeducted" | "balanceDue" | "total">;
  heading: boolean; fetcher: FetcherWithComponents<unknown>; onSubmit: () => void; onCancel: () => void; methods: PaymentMethodsState;
  /** The method the form opens with; the list's preset when absent. */
  initialChoice?: PaymentChoiceFields;
  /** The provider of the report's notice («Recibiste 20.00 por <billetera>»): an approval presets the single wallet of that provider. */
  noticeProvider?: WalletProvider | null;
  /** What the amount opens with instead of the balance: the amount received by a report with the notice. */
  prefill?: Money;
  /** Products came in from the chat after the receipt: an approval opens without an amount and says why. */
  amountUnknown?: boolean }>;

export function PaymentDecisionForm({ kind, paymentId, order, heading, fetcher, onSubmit, onCancel, methods, initialChoice, noticeProvider = null, prefill, amountUnknown = false }: FormProps) {
  const { t, i18n } = useTranslation();
  const opening = kind === "approve" && prefill ? prefill : order.balanceDue;
  const unknown = kind === "approve" && amountUnknown && !prefill;
  const [typedDraft, setDraft] = useState<Omit<PaymentDraft, "choice">>({ amount: !unknown && opening.amount > 0 ? opening.amount.toFixed(2) : "", deductStockIfPartial: false });
  // The preset follows the list while the seller has not chosen: it may arrive after the form opened.
  const [picked, setPicked] = useState<PaymentChoiceFields | null | undefined>(undefined);
  const choice = picked !== undefined ? picked : initialChoice ?? presetChoice(methods, kind === "approve" ? { kind: "approve", noticeProvider } : { kind: "record" });
  const draft: PaymentDraft = { ...typedDraft, choice };
  const [reason, setReason] = useState("");
  const pending = fetcher.state !== "idle";

  const checked = checkPaymentAmount(draft.amount, order.balanceDue);
  const typed = checked.success ? checked.data : null;
  // A report on an order with nothing left to collect cannot be approved: the only step is to reject it.
  const alreadyPaid = kind === "approve" && order.balanceDue.amount === 0;
  // An amount left empty on purpose is not an error until something is typed.
  const problem = kind === "reject" || alreadyPaid || checked.success || (unknown && draft.amount === "") ? null : checked.error.problem;
  const blocked = kind !== "reject" && (alreadyPaid || !checked.success || methods.kind !== "ready" || choice === null);
  const stockBox = kind !== "reject" && offersPartialStockDeduction(order, typed);
  const submitLabel = kind === "reject" ? t("orders.rejectConfirm") : kind === "register" ? t("orders.confirmPayment")
    : typed ? t("orders.approvePaymentAmount", { amount: formatCurrency(typed.amount, typed.currency, i18n.language) }) : t("orders.approvePayment");

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || blocked) return;
    onSubmit();
    const body = new FormData();
    body.set("paymentId", paymentId);
    if (kind === "reject") { body.set("operation", "reject"); body.set("reason", reason); }
    else {
      body.set("operation", "confirm"); body.set("source", kind === "register" ? "manual" : "buyer_report");
      body.set("currency", order.total.currency); body.set("amount", draft.amount); for (const [name, value] of Object.entries(choice ? choiceRequestFields(choice) : {})) body.set(name, value);
      if (stockBox && draft.deductStockIfPartial) body.set("deductStockIfPartial", "on");
    }
    fetcher.submit(body, { method: "post" });
  }

  return <form onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-2 sm:items-start">
    {kind === "reject" ? <>
      {heading && <div className="col-span-full flex flex-col gap-1"><h3 className="font-semibold">{t("orders.rejectTitle")}</h3><p className="text-muted-foreground">{t("orders.rejectBody")}</p></div>}
      <Field className="col-span-full min-w-0"><FieldLabel htmlFor={`reject-reason-${paymentId}`}>{t("orders.rejectReasonLabel")}</FieldLabel>
        <Input id={`reject-reason-${paymentId}`} className="h-control" maxLength={200} value={reason} onChange={event => setReason(event.target.value)} autoFocus /></Field>
    </> : <>
      {alreadyPaid ? <p role="status" className="col-span-full text-sm text-muted-foreground">{t("orders.paymentPaidAlready")}</p>
        : <PaymentFields value={draft} onChange={({ choice: next, ...rest }) => { setDraft(rest); if (next !== null && (choice === null || choiceKey(next) !== choiceKey(choice))) setPicked(next); }} methods={methods} chooseHint={kind === "approve"} amountNote={unknown ? t("orders.amountAfterChatAdditions") : undefined} showStockBox={stockBox} autoFocusAmount error={problem ? paymentAmountMessage(t, i18n.language, problem, order.balanceDue) : null} />}</>}
    <div className="col-span-full flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <Button type="button" variant="outline" className="min-h-touch md:min-h-control" onClick={onCancel}>{t(kind === "reject" ? "orders.backDecision" : "orders.cancelDecision")}</Button>
      <Button type="submit" variant={kind === "reject" ? "destructive" : "default"} className="min-h-touch md:min-h-control" disabled={pending || blocked}>{submitLabel}</Button>
    </div>
  </form>;
}
