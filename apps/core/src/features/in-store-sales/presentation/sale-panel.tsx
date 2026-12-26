import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { UserRound } from "lucide-react";
import type { Money } from "@shared/money";
import { Button } from "@core/app/components/ui/button";
import { formatCurrency } from "@core/app/format-currency";
import { SaleLines } from "@core/src/features/in-store-sales/presentation/sale-lines";
import { unitsOf, type SaleAction, type SaleLine } from "@core/src/features/in-store-sales/presentation/sale-state";

/** The sale: its customer, its products and, always in sight, the total and what comes next. Only the products scroll. */
export function SalePanel({ customerName, onCustomer, customerDisabled, lines, added, dispatch, total, resolving, action }: Readonly<{
  /** `null` is «Público general». */
  customerName: string | null;
  onCustomer: () => void;
  customerDisabled: boolean;
  lines: readonly SaleLine[];
  added: Readonly<{ variantId: string }> | null;
  dispatch: ((action: SaleAction) => void) | null;
  total: Money;
  /** Some scanned codes are still being looked up. */
  resolving: boolean;
  /** **Cobrar**, **Confirmar cobro** or **Verificar de nuevo**. */
  action: ReactNode;
}>) {
  const { t, i18n } = useTranslation();
  return <div className="flex min-h-0 flex-1 flex-col bg-card text-card-foreground">
    <div className="flex min-h-16 shrink-0 items-center gap-3 border-b px-4">
      <UserRound aria-hidden="true" className="size-5 shrink-0" />
      <p className="min-w-0 flex-1 truncate font-medium"><span className="sr-only">{t("inStoreSale.customer.label")}: </span>{customerName ?? t("inStoreSale.customer.general")}</p>
      <Button type="button" variant="link" className="-mr-3 min-h-touch" disabled={customerDisabled} onClick={onCustomer}>
        {t(customerName === null ? "inStoreSale.customer.add" : "inStoreSale.customer.change")}</Button>
    </div>
    <SaleLines lines={lines} added={added} dispatch={dispatch} />
    <div className="flex shrink-0 flex-col gap-3 border-t p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="text-muted-foreground">{t("inStoreSale.lines.products", { count: unitsOf(lines) })}</span>
        <span className="ml-auto text-[2rem] leading-10 font-semibold tabular-nums"><span className="sr-only">{t("inStoreSale.lines.total")} </span>{formatCurrency(total.amount, total.currency, i18n.language)}</span>
      </div>
      {resolving && <p role="status" className="text-sm text-muted-foreground">{t("inStoreSale.lines.resolving")}</p>}
      {action}
    </div>
  </div>;
}
