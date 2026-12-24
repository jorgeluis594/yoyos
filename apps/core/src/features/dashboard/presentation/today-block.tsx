import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { ChevronRight } from "lucide-react";
import type { Money } from "@shared/money";
import { formatCurrency } from "@core/app/format-currency";
import { Card } from "@core/app/components/ui/card";
import type { Today } from "@core/src/features/dashboard/domain/dashboard";
import { linkCardClass } from "./link-card";

/** A figure of the day: its label, one line per value and what qualifies it. */
function Figure({ label, values, notes = [] }: Readonly<{ label: string; values: readonly string[]; notes?: readonly string[] }>) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="text-sm text-muted-foreground">{label}</span>{" "}
      {values.map((value) => <span key={value} className="break-words text-2xl font-semibold tabular-nums">{value}</span>)}{" "}
      {notes.map((note) => <span key={note} className="text-sm text-muted-foreground">{note}</span>)}
    </span>
  );
}

export function TodayBlock({ today, receivableLink }: Readonly<{ today: Today; receivableLink: string }>) {
  const { t, i18n } = useTranslation();
  const amount = (money: Money) => formatCurrency(money.amount, money.currency, i18n.language);
  const figures = [
    { key: "sold", label: t("dashboard.today.sold"), values: today.sold.map(amount), notes: today.soldYesterday.map((money) => t("dashboard.today.yesterday", { amount: amount(money) })) },
    { key: "received", label: t("dashboard.today.received"), values: today.received.map(amount), notes: [t("dashboard.today.fromToday")] },
    { key: "orders", label: t("dashboard.today.orders"), values: [String(today.orders)] },
    ...(today.averageTicket.length ? [{ key: "ticket", label: t("dashboard.today.averageTicket"), values: today.averageTicket.map(amount) }] : []),
  ];
  const owing = today.receivable.orders > 0;
  const receivable = <Figure label={t("dashboard.today.receivable")} values={today.receivable.owed.map(amount)}
    notes={[owing ? t("dashboard.today.receivableOrders", { count: today.receivable.orders }) : t("dashboard.today.wholeStore")]} />;
  return (
    <section aria-labelledby="dashboard-today" className="flex flex-col gap-3">
      <h2 id="dashboard-today" className="text-lg font-semibold">{t("dashboard.today.title")}</h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {figures.map(({ key, ...figure }) => <li key={key}><Card className="flex h-full p-4"><Figure {...figure} /></Card></li>)}
        <li className={figures.length % 2 === 0 ? "sm:col-span-2" : undefined}>
          {owing
            ? <Link to={receivableLink} className={`${linkCardClass} h-full`}>{receivable}<ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /></Link>
            : <Card className="flex h-full p-4">{receivable}</Card>}
        </li>
      </ul>
    </section>
  );
}
