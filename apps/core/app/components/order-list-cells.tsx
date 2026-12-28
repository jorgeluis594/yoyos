import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";
import { formatCurrency } from "@core/app/format-currency";
import { Badge } from "@core/app/components/ui/badge";
import { titleCase } from "@core/app/components/zone-entries";
import { salesTimeZone } from "@shared/orders-date";

const locale = (language: string) => language === "pt" ? "pt-BR" : "es-PE";

/** «11 dic», with the year only when it is not the current one in the sales time zone. */
export function listDay(day: Date, language: string, today: string) {
  const year = new Intl.DateTimeFormat("en-CA", { timeZone: salesTimeZone, year: "numeric" }).format(day);
  const text = day.toLocaleDateString(locale(language), { day: "numeric", month: "short", timeZone: salesTimeZone, ...(year === today.slice(0, 4) ? {} : { year: "numeric" }) });
  return text.replace(/\./g, "").replace(/ de /g, " ");
}

/** «11 dic · 3:05 p. m.» in sales time. */
export function listDateTime(iso: string, language: string, today: string) {
  const date = new Date(iso);
  return `${listDay(date, language, today)} · ${date.toLocaleTimeString(locale(language), { hour: "numeric", minute: "2-digit", timeZone: salesTimeZone })}`;
}

function Done({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground"><Check className="size-3.5 shrink-0 text-success" aria-hidden="true" />{children}</span>;
}

type Money = Readonly<{ amount: number; currency: string }>;
/** What the state cells read of an order; the detail's orders carry no `district`. */
export type OrderStateRow = Readonly<{
  status: "active" | "cancelled" | "completed" | string; paymentStatus: string; deliveryStatus: string;
  total: Money; balanceDue: Money; district?: string | null;
}>;

export function PaymentState({ sale }: { sale: OrderStateRow }) {
  const { t, i18n } = useTranslation();
  if (sale.status === "cancelled") return <span className="text-sm text-muted-foreground">{t("orderList.state.cancelled")}</span>;
  if (sale.status === "completed") return <Done>{t("orderList.state.completed")}</Done>;
  if (sale.paymentStatus === "paid") return <Done>{t("orderList.state.paid")}</Done>;
  if (sale.balanceDue.amount < sale.total.amount)
    return <Badge variant="warning">{t("orderList.state.balance", { amount: formatCurrency(sale.balanceDue.amount, sale.balanceDue.currency as Parameters<typeof formatCurrency>[1], i18n.language) })}</Badge>;
  return <Badge variant="warning">{t("orderList.state.unpaid")}</Badge>;
}

export function DeliveryState({ sale }: { sale: OrderStateRow }) {
  const { t } = useTranslation();
  if (sale.status !== "active") return null;
  const state = sale.deliveryStatus === "delivered" ? <Done>{t("orderList.state.delivered")}</Done>
    : sale.deliveryStatus === "shipped" ? <Badge variant="info">{t("orderList.state.shipped")}</Badge>
      : <Badge variant="secondary">{t("orderList.state.undelivered")}</Badge>;
  return <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">{state}{sale.district && <span className="text-sm text-muted-foreground">{titleCase(sale.district)}</span>}</span>;
}
