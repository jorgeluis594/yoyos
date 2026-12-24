import { useId, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { useTranslation } from "react-i18next";
import { walletProviderLabel } from "@shared/wallet-providers";
import type { Money } from "@shared/money";
import { registerPaymentResponseSchema, type OrderAggregateResponse } from "@shared/contracts/orders";
import { walletCandidatesResponseSchema } from "@shared/contracts/wallet-payments";
import { moneySchema } from "@shared/contracts/money";
import { Button } from "@core/app/components/ui/button";
import { jsonBody, RequestError, requestJson } from "@core/app/lib/request";
import { discountHeaders } from "@core/src/features/orders/presentation/discounts-client";
import { walletTime, type PaymentFormat, type WalletReading } from "@core/src/features/orders/presentation/payment-row";

type WalletCandidate = z.infer<typeof walletCandidatesResponseSchema>["candidates"][number];

/** What **Es este pago** came back with. `not_sent` never left the browser; `no_answer` may or may not have been applied. */
export type WalletPickOutcome =
  | Readonly<{ kind: "confirmed"; order: OrderAggregateResponse }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "reviewed" }>
  | Readonly<{ kind: "refused"; code: string; balanceDue?: Money }>
  | Readonly<{ kind: "not_sent" }>
  | Readonly<{ kind: "no_answer" }>;

const errorBodySchema = z.object({ code: z.string(), balanceDue: moneySchema.optional() });
const walletPaymentsPath = (orderId: string, paymentId: string) => `/api/orders/${encodeURIComponent(orderId)}/payments/${encodeURIComponent(paymentId)}`;

function refusedPick(error: unknown): WalletPickOutcome {
  if (error instanceof TypeError || (error instanceof RequestError && error.status === 0)) return { kind: "not_sent" };
  // A refusal whose body cannot be read says nothing about what happened.
  if (!(error instanceof RequestError) || error.status >= 500 || error.body === null) return { kind: "no_answer" };
  const body = errorBodySchema.safeParse(error.body);
  const code = body.success ? body.data.code : "INVALID_INPUT";
  if (code === "WALLET_PAYMENT_UNAVAILABLE") return { kind: "unavailable" };
  if (code === "PAYMENT_CONFLICT") return { kind: "reviewed" };
  return { kind: "refused", code, ...(body.success && body.data.balanceDue ? { balanceDue: body.data.balanceDue } : {}) };
}

type Props = Readonly<{
  orderId: string;
  paymentId: string;
  /** What the report would pay: the order total, the amount every candidate has to the cent. */
  total: Money;
  format: Pick<PaymentFormat, "amount">;
  /** The answer to this report's decision is unknown: **Es este pago** waits until the order reloads. */
  disabled: boolean;
  /** Every answer of **Es este pago**, so the card can say it and reload the order. */
  onOutcome: (outcome: WalletPickOutcome) => void;
}>;

/** Read payments that could belong to a pending report: nothing when there are none, never in the way of Aprobar and Rechazar. */
export function WalletCandidates({ orderId, paymentId, total, format, disabled, onOutcome }: Props) {
  const { t, i18n } = useTranslation();
  const picked = useRef(false);
  const headingId = useId();
  const language = i18n.language;
  const queryClient = useQueryClient();
  const queryKey = ["orders", orderId, "wallet-candidates", paymentId];
  const { data, isError, refetch } = useQuery({ queryKey,
    queryFn: ({ signal }) => requestJson(`${walletPaymentsPath(orderId, paymentId)}/wallet-candidates`, walletCandidatesResponseSchema, { signal }) });
  // Repeating the same pick never records a second payment: core answers PAYMENT_CONFLICT or the stored order.
  const { mutateAsync, isPending } = useMutation({ mutationFn: (walletPaymentId: string) =>
    requestJson(`${walletPaymentsPath(orderId, paymentId)}/wallet-match`, registerPaymentResponseSchema, jsonBody("POST", { walletPaymentId }, discountHeaders)) });

  async function pick(candidate: WalletCandidate) {
    // A second press while the answer is in flight never sends again.
    if (picked.current || disabled) return;
    picked.current = true;
    const outcome = await mutateAsync(candidate.id).then(({ order }): WalletPickOutcome => ({ kind: "confirmed", order }), refusedPick);
    picked.current = false;
    onOutcome(outcome);
    // The list still has the payment that is gone: it is dropped before it is read again.
    if (outcome.kind === "unavailable") void queryClient.resetQueries({ queryKey, exact: true });
  }

  if (!data && !isError) return <p role="status" className="text-sm text-muted-foreground">{t("orders.walletCandidatesLoading")}</p>;
  if (!data) return <div className="flex flex-wrap items-center gap-2 text-sm">
    <p role="alert">{t("orders.walletCandidatesError")}</p>
    <Button type="button" variant="outline" size="sm" className="min-h-touch md:min-h-control" onClick={() => void refetch()}>{t("orders.walletCandidatesRetry")}</Button></div>;
  if (data.candidates.length === 0) return null;
  return <section aria-labelledby={headingId} className="flex flex-col gap-2 border-t pt-3 text-sm">
    <h3 id={headingId} className="font-medium tabular-nums">{t("orders.walletCandidatesTitle", { amount: format.amount(total) })}</h3>
    <ul className="flex flex-col gap-2">{data.candidates.map(candidate => {
      const provider = walletProviderLabel(candidate.provider);
      const time = walletTime(candidate.occurredAt, language);
      const code = candidate.code;
      return <li key={candidate.id} data-testid="wallet-candidate" className="flex flex-wrap items-center justify-between gap-2">
        <span aria-hidden="true" className="min-w-0 break-words tabular-nums">{code ? t("orders.walletLineCode", { provider, sender: candidate.senderName, code, time }) : t("orders.walletLine", { provider, sender: candidate.senderName, time })}</span>
        <span className="sr-only">{code ? t("orders.walletLineCodeSr", { provider, sender: candidate.senderName, code, time }) : t("orders.walletLineSr", { provider, sender: candidate.senderName, time })}</span>
        <Button type="button" variant="outline" size="sm" className="min-h-touch md:min-h-control" disabled={disabled || isPending}
          aria-label={t("orders.walletPickName", { provider, sender: candidate.senderName, time })} onClick={() => void pick(candidate)}>{t("orders.walletPick")}</Button>
      </li>;
    })}</ul>
  </section>;
}


/** «Confirmado automáticamente · Cód. 482» and when the payment arrived. A pick of the seller shows the code and the time, not the automatic label. */
export function ConfirmedByWallet({ reading, when }: Readonly<{ reading: WalletReading; when: string }>) {
  const { t } = useTranslation();
  const code = reading.code;
  const spoken = (text: string, speech: string) => <p className="font-medium"><span aria-hidden="true">{text}</span><span className="sr-only">{speech}</span></p>;
  return <>
    {reading.automatic ? code ? spoken(t("orders.walletAutoConfirmedWithCode", { code }), t("orders.walletAutoConfirmedWithCodeSr", { code })) : <p className="font-medium">{t("orders.walletAutoConfirmed")}</p>
      : code && spoken(t("orders.walletCode", { code }), t("orders.walletCodeSr", { code }))}
    <p className="text-muted-foreground">{when}</p>
  </>;
}
