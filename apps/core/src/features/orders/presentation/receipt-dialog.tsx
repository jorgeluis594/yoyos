import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useFetcher } from "react-router";
import { useTranslation } from "react-i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { RetryableImage } from "@core/src/shared/images/presentation/retryable-image";
import { SelectPortalContainer } from "@core/app/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { paymentErrorKey, paymentErrorText, PaymentDecisionForm, type DecisionKind, type PaymentDecisionResult } from "@core/src/features/orders/presentation/payment-decision-form";
import { amountMismatchOf, paymentDate, reportedAt, visibleAmountMismatch, type PaymentFormat } from "@core/src/features/orders/presentation/payment-row";
import { AmountMismatchNotice } from "@core/src/features/orders/presentation/amount-mismatch-notice";
import { approvalPrefill } from "@core/src/features/orders/presentation/approval-prefill";
import type { PaymentChoiceFields, PaymentMethodsState } from "@core/src/features/orders/presentation/payment-methods-state";

type Order = OrderAggregateResponse;
export type PaymentDialogKind = "receipt" | DecisionKind;
type Step = "choose" | "approve" | "reject";

type Props = Readonly<{ kind: PaymentDialogKind; paymentId: string; payment: Order["payments"][number] | null; order: Order; receiptUrl: string | null;
  format: PaymentFormat; onClose: () => void; onDone: (paymentId: string, result: PaymentDecisionResult) => void; onSubmitted: (paymentId: string) => void; onUncertain: (paymentId: string) => void; onCloseAutoFocus: (event: Event) => void;
  /** The methods the company offers, and the one a registered payment opens with. */
  methods: PaymentMethodsState; initialChoice?: PaymentChoiceFields;
  /** When set, Aprobar stays focusable but does nothing, and this note describes why. Rechazar is not affected. */
  approveBlockedNote?: string;
  /** The read payments that could pay a pending report, and what the last **Es este pago** answered. */
  walletCandidates?: ReactNode; walletNotice?: ReactNode }>;

function ReceiptImage({ url, className }: { url: string; className: string }) {
  const { t } = useTranslation();
  return <RetryableImage url={url} alt={t("orders.receiptAlt")} className={className} failedText={t("orders.receiptLoadFailed")} retryText={t("orders.receiptRetry")} />;
}

export function PaymentDialog({ kind, paymentId, payment, order, receiptUrl, format, onClose, onDone, onSubmitted, onUncertain, onCloseAutoFocus, methods, initialChoice, approveBlockedNote, walletCandidates, walletNotice }: Props) {
  const { t, i18n } = useTranslation();
  const approveNoteId = useId();
  const [step, setStep] = useState<Step>(kind === "receipt" ? "choose" : kind === "reject" ? "reject" : "approve");
  // A failure is shown until the seller changes step or submits again; the fetcher keeps the last answer.
  const [dismissed, setDismissed] = useState<unknown>(null);
  // The modal traps outside clicks, so the method select opens inside the dialog itself (as the sheets do).
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const fetcher = useFetcher<PaymentDecisionResult>();
  const handled = useRef<unknown>(null);
  useEffect(() => {
    const result = fetcher.data;
    if (fetcher.state !== "idle" || !result || handled.current === result) return;
    handled.current = result;
    if ("success" in result && result.success) onDone(paymentId, result);
    else if ("error" in result && result.error && paymentErrorKey(String(result.error)) === "orders.paymentUncertain") onUncertain(paymentId);
  }, [fetcher.state, fetcher.data, paymentId, onDone, onUncertain]);
  const answer = fetcher.state === "idle" && fetcher.data !== dismissed ? fetcher.data : undefined;
  const failure = answer && "error" in answer && answer.error ? String(answer.error) : "";
  const failureBalance = answer && "balanceDue" in answer ? answer.balanceDue : undefined;
  // A report on an order with nothing left to collect cannot be approved, only rejected.
  const paidAlready = order.balanceDue.amount === 0;
  const clearFailure = () => setDismissed(fetcher.data);
  const withReceipt = kind === "receipt" && receiptUrl !== null;
  const reviewable = kind === "register" || (payment?.status === "reported" && !order.cancelled);
  const back = () => kind === "receipt" ? (clearFailure(), setStep("choose")) : onClose();
  const title = kind === "receipt" ? t("orders.receiptTitle") : kind === "register" ? t("orders.registerPaymentTitle")
    : kind === "approve" ? t("orders.approvePaymentTitle") : t("orders.rejectTitle");
  const description = kind === "receipt" && payment ? t("orders.receiptSubtitle", { number: order.number, date: format.date(reportedAt(payment) ?? paymentDate(payment)) })
    : kind === "reject" ? t("orders.rejectBody") : kind === "register" ? t("orders.registerPaymentHint") : t("orders.orderPendingBalance", { amount: format.amount(order.balanceDue) });
  const state = payment?.status === "confirmed" ? "paymentStateConfirmed" : payment?.status === "rejected" ? "paymentStateRejected"
    : payment?.status === "voided" ? "paymentStateVoided" : "paymentStateCancelled";
  const deciding = step !== "choose" && reviewable;
  // The notice is shown while the order's total differs from what was received; the prefill is the received amount either way, capped at the balance.
  const noticeShown = reviewable && !order.cancelled ? visibleAmountMismatch(payment, order.total) : null;
  const received = reviewable ? amountMismatchOf(payment)?.amount : undefined;
  const prefill = received ? approvalPrefill(order.balanceDue, received) : undefined;
  const amountUnknown = !received && payment?.status === "reported" && payment.data.productsAddedAfterReport === true;
  // After core refuses an amount above the balance the order reloads with that same balance, and the amount field already says «Supera el saldo pendiente de X»: one message, not two.
  const explainedInline = failure === "PAYMENT_EXCEEDS_BALANCE" && failureBalance?.amount === order.balanceDue.amount && deciding && kind !== "reject" && step !== "reject";
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent ref={setContent} closeLabel={t("orders.receiptClose")} onCloseAutoFocus={onCloseAutoFocus} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
      <SelectPortalContainer.Provider value={content}>
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
      <div className={withReceipt && deciding ? "grid gap-4 sm:grid-cols-2" : "grid gap-4"}>
        {withReceipt && <div className={deciding ? "sticky top-0 z-10 bg-popover pb-2 sm:static" : ""}>
          <ReceiptImage url={receiptUrl} className={deciding ? "max-h-32 sm:max-h-[50dvh]" : "max-h-[60dvh]"} /></div>}
        <div className="flex flex-col gap-3">
          {noticeShown && <AmountMismatchNotice notice={noticeShown} total={order.total} format={format} />}
          {kind === "receipt" && step === "choose" && reviewable && walletCandidates}
          {kind === "receipt" && step === "choose" && walletNotice}
          {deciding ? <PaymentDecisionForm kind={kind === "receipt" ? step as DecisionKind : kind} paymentId={paymentId} order={order}
              heading={kind === "receipt"} prefill={prefill} amountUnknown={amountUnknown} fetcher={fetcher} methods={methods} initialChoice={initialChoice} noticeProvider={amountMismatchOf(payment)?.provider ?? null} onSubmit={() => { clearFailure(); onSubmitted(paymentId); }} onCancel={back} />
            : reviewable ? <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-medium tabular-nums">{t("orders.orderPendingBalance", { amount: format.amount(order.balanceDue) })}</p>
              <div className="flex gap-2">
                <Button type="button" variant="outline" className="min-h-touch text-destructive md:min-h-control" onClick={() => { clearFailure(); setStep("reject"); }}>{t("orders.reject")}</Button>
                <Button type="button" className="min-h-touch md:min-h-control aria-disabled:cursor-not-allowed aria-disabled:opacity-50" aria-disabled={approveBlockedNote || paidAlready ? true : undefined} aria-describedby={approveBlockedNote || paidAlready ? approveNoteId : undefined}
                  onClick={() => { if (approveBlockedNote || paidAlready) return; clearFailure(); setStep("approve"); }}>{t("orders.approve")}</Button></div>
              {(approveBlockedNote || paidAlready) && <p id={approveNoteId} className="basis-full text-sm text-muted-foreground">{paidAlready ? t("orders.paymentPaidAlready") : approveBlockedNote}</p>}</div>
            : <p className="text-sm font-medium">{t(`orders.${state}`)}</p>}
          {failure && !explainedInline && <Alert variant="destructive"><AlertDescription role="alert">{paymentErrorText(t, i18n.language, failure, failureBalance)}</AlertDescription></Alert>}
        </div>
      </div>
      </SelectPortalContainer.Provider>
    </DialogContent>
  </Dialog>;
}
