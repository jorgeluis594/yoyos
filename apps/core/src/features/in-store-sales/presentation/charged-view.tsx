import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";
import { Link } from "react-router";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { formatCurrency } from "@core/app/format-currency";
import type { ChargeState } from "@core/src/features/in-store-sales/presentation/charge-state";

/** The sale just charged, until the next one starts. */
export function ChargedView({ charge, orderHref, printFailed, onPrint, onNewSale }: Readonly<{
  charge: Extract<ChargeState, { step: "charged" }>; orderHref: string; printFailed: boolean; onPrint: () => void; onNewSale: () => void;
}>) {
  const { t, i18n } = useTranslation();
  const { sale, change, voucher } = charge;
  const doubt = voucher.kind !== "none" && (voucher.outcome === "failed" || voucher.outcome === "unknown") ? voucher.outcome : null;
  return <div className="min-h-0 flex-1 overflow-y-auto px-4 py-10 md:py-22">
    <div className="mx-auto flex max-w-130 flex-col items-center gap-4 text-center">
      <span className="grid size-16 place-items-center rounded-full bg-[var(--success-surface)] text-[var(--success)]"><Check aria-hidden="true" className="size-8" /></span>
      <div role="status"><h2 className="text-lg font-semibold">{t("inStoreSale.done.sale", { number: sale.number })}</h2></div>
      {change && <p className="flex flex-col pt-2"><span className="text-lg text-muted-foreground">{t("inStoreSale.charge.change")}</span>{" "}
        <span className="text-[3.25rem] leading-tight font-semibold tabular-nums md:text-7xl">{formatCurrency(change.amount, change.currency, i18n.language)}</span></p>}
      {voucher.kind !== "none" && doubt && <Alert variant="destructive" className="text-left"><AlertDescription>
        {t(`inStoreSale.voucher.${doubt === "failed" ? "issueFailed" : "issueUnknown"}.${voucher.kind}`)} {t("inStoreSale.voucher.check")}</AlertDescription></Alert>}
      {printFailed && <Alert variant="destructive" className="text-left"><AlertDescription>{t("inStoreSale.done.printFailed")}</AlertDescription></Alert>}
      <div className="flex w-full flex-col gap-3 pt-4 sm:flex-row">
        <Button type="button" variant="outline" className="h-16 flex-1 border-input bg-card text-lg font-semibold dark:bg-card max-sm:flex-none" onClick={onPrint}>{t("inStoreSale.done.print")}</Button>
        <Button type="button" className="h-16 flex-1 text-lg font-semibold max-sm:order-first max-sm:flex-none" onClick={onNewSale}>{t("inStoreSale.done.newSale")}</Button>
      </div>
      <Button asChild variant="link" className="min-h-touch text-[0.9375rem]"><Link to={orderHref}>{t("inStoreSale.done.view")}</Link></Button>
    </div>
  </div>;
}
