import { TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { walletProviderLabel } from "@shared/wallet-providers";
import { walletWhen, type AmountMismatch, type PaymentFormat } from "@core/src/features/orders/presentation/payment-row";

type Props = Readonly<{ notice: AmountMismatch; total: OrderAggregateResponse["total"]; format: PaymentFormat }>;

/** «El nombre coincide, pero el monto no»: what was received, and the order's current total. The caller decides whether it shows (see `visibleAmountMismatch`). */
export function AmountMismatchNotice({ notice, total, format }: Props) {
  const { t, i18n } = useTranslation();
  const values = { amount: format.amount(notice.amount), provider: walletProviderLabel(notice.provider), total: format.amount(total),
    when: walletWhen(notice.occurredAt, i18n.language, new Date(), format, time => t("orders.walletToday", { time })) };
  const code = notice.code;
  return <div role="note" data-testid="amount-mismatch-notice" className="flex items-start gap-2 rounded-lg border border-[var(--warning)]/40 bg-[var(--warning-surface)] p-3 text-sm text-[var(--warning)]">
    <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
    <div className="grid min-w-0 gap-0.5">
      <p className="font-medium">{t("orders.amountMismatchTitle")}</p>
      {code ? <p className="tabular-nums">
        <span aria-hidden="true">{t("orders.amountMismatchBody", { ...values, code: ` · ${t("orders.walletCode", { code })}` })}</span>
        <span className="sr-only">{t("orders.amountMismatchBody", { ...values, code: `, ${t("orders.walletCodeSr", { code })}` })}</span></p>
        : <p className="tabular-nums">{t("orders.amountMismatchBody", { ...values, code: "" })}</p>}
    </div>
  </div>;
}
