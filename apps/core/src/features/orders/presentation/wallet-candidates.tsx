import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { walletProviderLabel } from "@shared/wallet-providers";
import type { Money } from "@shared/money";
import { Button } from "@core/app/components/ui/button";
import { pickWalletPayment, readWalletCandidates, type CandidatesRead, type WalletCandidate, type WalletPickOutcome } from "@core/src/features/orders/presentation/wallet-match-client";
import { walletTime, type PaymentFormat, type WalletReading } from "@core/src/features/orders/presentation/payment-row";

type Load = Readonly<{ kind: "loading" }> | CandidatesRead;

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
  // Each read has a number: an answer that is not the current read's means the block is loading.
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<Readonly<{ attempt: number; read: CandidatesRead }> | null>(null);
  const [picking, setPicking] = useState(false);
  const picked = useRef(false);
  const headingId = useId();
  const language = i18n.language;
  useEffect(() => {
    const controller = new AbortController();
    void readWalletCandidates(orderId, paymentId, controller.signal).then(read => { if (!controller.signal.aborted) setAnswer({ attempt, read }); });
    return () => controller.abort();
  }, [orderId, paymentId, attempt]);
  const load: Load = answer?.attempt === attempt ? answer.read : { kind: "loading" };
  const reload = () => setAttempt(current => current + 1);

  async function pick(candidate: WalletCandidate) {
    // A second press while the answer is in flight never sends again.
    if (picked.current || disabled) return;
    picked.current = true;
    setPicking(true);
    const outcome = await pickWalletPayment(orderId, paymentId, candidate.id);
    picked.current = false;
    setPicking(false);
    onOutcome(outcome);
    if (outcome.kind === "unavailable") reload();
  }

  if (load.kind === "loading") return <p role="status" className="text-sm text-muted-foreground">{t("orders.walletCandidatesLoading")}</p>;
  if (load.kind === "failed") return <div className="flex flex-wrap items-center gap-2 text-sm">
    <p role="alert">{t("orders.walletCandidatesError")}</p>
    <Button type="button" variant="outline" size="sm" className="min-h-touch md:min-h-control" onClick={reload}>{t("orders.walletCandidatesRetry")}</Button></div>;
  if (load.candidates.length === 0) return null;
  return <section aria-labelledby={headingId} className="flex flex-col gap-2 rounded-md border bg-muted/30 p-3 text-sm">
    <h3 id={headingId} className="font-medium tabular-nums">{t("orders.walletCandidatesTitle", { amount: format.amount(total) })}</h3>
    <ul className="flex flex-col gap-2">{load.candidates.map(candidate => {
      const provider = walletProviderLabel(candidate.provider);
      const time = walletTime(candidate.occurredAt, language);
      const code = candidate.code;
      return <li key={candidate.id} data-testid="wallet-candidate" className="flex flex-wrap items-center justify-between gap-2">
        <span aria-hidden="true" className="min-w-0 break-words tabular-nums">{code ? t("orders.walletLineCode", { provider, sender: candidate.senderName, code, time }) : t("orders.walletLine", { provider, sender: candidate.senderName, time })}</span>
        <span className="sr-only">{code ? t("orders.walletLineCodeSr", { provider, sender: candidate.senderName, code, time }) : t("orders.walletLineSr", { provider, sender: candidate.senderName, time })}</span>
        <Button type="button" variant="outline" size="sm" className="min-h-touch md:min-h-control" disabled={disabled || picking}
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
