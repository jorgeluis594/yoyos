import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { DescriptionDetails, DescriptionItem, DescriptionList, DescriptionTerm } from "@core/app/components/ui/description-list";
import { differenceText, momentOf, money } from "@core/src/features/cash-register/presentation/register-format";
import type { ExpenseJson, MoneyJson, ShiftSummaryJson } from "@core/src/features/cash-register/presentation/schemas";
import { personNameText } from "@core/src/features/users/presentation/person-name-text";

function Block({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return <Card><CardHeader><CardTitle>{title}</CardTitle></CardHeader><CardContent className="flex flex-col gap-3">{children}</CardContent></Card>;
}

/** A term and its amount; the amount stays alone in the right column, so marks go under the term. */
function Line({ term, note, children }: Readonly<{ term: ReactNode; note?: ReactNode; children: ReactNode }>) {
  return <DescriptionItem className="flex-nowrap! items-start!">
    <DescriptionTerm className="min-w-0 break-words">{term}{note && <span className="block text-xs">{note}</span>}</DescriptionTerm>
    <DescriptionDetails className="shrink-0">{children}</DescriptionDetails>
  </DescriptionItem>;
}

/**
 * The summary of a shift, the same for the open one and for a closed one. `closing` adds what was counted; `onVoid` offers **Anular gasto** on
 * each expense that is not voided, and without it, `askAdmin` says whom to ask.
 */
export function ShiftSummaryView({ summary, closing, onVoid, askAdmin }: Readonly<{
  summary: ShiftSummaryJson;
  closing?: Readonly<{ countedAmount: MoneyJson; difference: MoneyJson }>;
  onVoid?: (expense: ExpenseJson) => void;
  askAdmin?: boolean;
}>) {
  const { t, i18n } = useTranslation();
  const amount = (value: MoneyJson) => money(value, i18n.language);
  return <div className="grid items-start gap-4 md:grid-cols-2">
    <Block title={t("cashRegister.summary.sales")}>
      <DescriptionList>
        <Line term={t("cashRegister.summary.salesCount")}>{summary.salesCount}</Line>
        <Line term={t("cashRegister.summary.sold")}>{amount(summary.soldAmount)}</Line>
      </DescriptionList>
    </Block>
    <Block title={t("cashRegister.summary.byMethod")}>
      {summary.byMethod.length === 0 ? <p className="text-sm text-muted-foreground">{t("cashRegister.summary.noSales")}</p> : <DescriptionList>
        {summary.byMethod.map((method) => <Line key={method.paymentMethodId ?? method.kind} term={method.name ?? t(`cashRegister.summary.methods.${method.kind}`)}>{amount(method.amount)}</Line>)}
      </DescriptionList>}
    </Block>
    <Block title={t("cashRegister.summary.cash")}>
      <DescriptionList>
        <Line term={t("cashRegister.summary.opening")}>{amount(summary.cash.opening)}</Line>
        <Line term={t("cashRegister.summary.received")}>{amount(summary.cash.received)}</Line>
        <Line term={t("cashRegister.summary.expenses")}>{amount(summary.cash.expenses)}</Line>
        <Line term={t("cashRegister.summary.expected")}><strong>{amount(summary.cash.expected)}</strong></Line>
        {closing && <>
          <Line term={t("cashRegister.summary.counted")}>{amount(closing.countedAmount)}</Line>
          <Line term={t("cashRegister.summary.difference")}><strong>{differenceText(t, closing.difference, i18n.language)}</strong></Line>
        </>}
      </DescriptionList>
    </Block>
    <Block title={t("cashRegister.summary.bySeller")}>
      {summary.bySeller.length === 0 ? <p className="text-sm text-muted-foreground">{t("cashRegister.summary.noSales")}</p> : <DescriptionList>
        {summary.bySeller.map((seller) => <Line key={seller.userId} term={personNameText(t, seller.name)} note={t("cashRegister.summary.sellerSales", { count: seller.salesCount })}>{amount(seller.amount)}</Line>)}
      </DescriptionList>}
    </Block>
    <div className="md:col-span-2">
      <Block title={t("cashRegister.summary.expenses")}>
        {summary.expenses.length === 0 ? <p className="text-sm text-muted-foreground">{t("cashRegister.summary.noExpenses")}</p> : <ul className="flex flex-col divide-y">
          {summary.expenses.map((expense) => <li key={expense.id} className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
            <div className="flex min-w-0 flex-col items-start gap-1">
              <span className="break-words font-medium">{expense.motive}</span>
              <span className="text-xs text-muted-foreground">{t("cashRegister.summary.recordedBy", { date: momentOf(expense.recordedAt, i18n.language), name: personNameText(t, expense.recordedByName) })}</span>
              {expense.voided && <><Badge variant="secondary">{t("cashRegister.summary.voided")}</Badge>
                <span className="text-xs text-muted-foreground">{t("cashRegister.summary.voidedBy", { name: personNameText(t, expense.voided.byName), date: momentOf(expense.voided.at, i18n.language) })}</span></>}
              {!expense.voided && onVoid && <Button type="button" variant="link" size="inline" aria-label={t("cashRegister.expense.voidNamed", { motive: expense.motive })}
                onClick={() => onVoid(expense)}>{t("cashRegister.expense.void")}</Button>}
            </div>
            <span className={expense.voided ? "shrink-0 tabular-nums text-muted-foreground line-through" : "shrink-0 tabular-nums"}>{amount(expense.amount)}</span>
          </li>)}
        </ul>}
        {askAdmin && summary.expenses.length > 0 && <p className="text-sm text-muted-foreground">{t("cashRegister.summary.askAdmin")}</p>}
      </Block>
    </div>
  </div>;
}
