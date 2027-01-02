import { BadgePercent, Calendar, MapPin, ShoppingBag, Store } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Card, CardContent } from "@core/app/components/ui/card";
import { formatAmount, valueText } from "@core/src/features/discounts/presentation/discount-format";
import type { DiscountSummary, SummaryDates } from "@core/src/features/discounts/presentation/discount-summary";

/** «5 de enero», «1» and «20 de diciembre de 2026» of stored calendar days, which have no time zone to move them. */
const dayText = (day: string, language: string, parts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(language === "pt" ? "pt-BR" : "es-PE", { ...parts, timeZone: "UTC" }).format(new Date(`${day}T00:00:00.000Z`));

export function summaryDatesText(dates: SummaryDates, language: string, t: TFunction): string {
  const long = { day: "numeric", month: "long" } as const;
  if (dates.kind === "from") return t("discounts.summary.from", { start: dayText(dates.start, language, long) });
  if (dates.kind === "day") return t("discounts.summary.day", { day: dayText(dates.day, language, long) });
  const full = dates.showsYear ? { ...long, year: "numeric" as const } : long;
  return t("discounts.summary.range", {
    start: dayText(dates.start, language, dates.sharesMonth ? { day: "numeric" } : full),
    end: dayText(dates.end, language, full),
  });
}

function reachText(reach: NonNullable<DiscountSummary["reach"]>, t: TFunction) {
  return reach.kind === "all_zones" ? t("discounts.reach.allZones") : t(`discounts.reach.${reach.kind}`, { count: reach.count });
}

export function DiscountSummaryCard({ summary, note, className }: Readonly<{ summary: DiscountSummary; note: string; className?: string }>) {
  const { t, i18n } = useTranslation();
  const { value, reach, dates } = summary;
  const Reach = reach?.kind === "products" ? ShoppingBag : MapPin;
  const Value = value?.kind === "minimum" ? ShoppingBag : BadgePercent;
  const lines: readonly (readonly [string, ReactNode, string] | null)[] = [
    value && ["value", <Value key="icon" aria-hidden="true" />, value.kind === "reduction" ? valueText(value.value, i18n.language, t)
      : t("discounts.summary.minimum", { amount: formatAmount(value.amount, i18n.language) })],
    reach && ["reach", <Reach key="icon" aria-hidden="true" />, reachText(reach, t)],
    dates && ["dates", <Calendar key="icon" aria-hidden="true" />, summaryDatesText(dates, i18n.language, t)],
    ["store", <Store key="icon" aria-hidden="true" />, t("discounts.summary.notInStore")],
  ];
  return <Card role="region" aria-labelledby="discount-summary-title" className={className}>
    <CardContent className="flex flex-col gap-3 p-4">
      <h2 id="discount-summary-title" className="text-lg font-semibold">{t("discounts.summary.title")}</h2>
      {summary.name && <p className="break-words font-medium">{summary.name}</p>}
      <ul className="flex flex-col gap-2 text-sm [&_svg]:size-icon-inline [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
        {lines.map((line) => line && <li key={line[0]} className="flex items-center gap-2">{line[1]}{line[2]}</li>)}
      </ul>
      <p className="border-t pt-3 text-sm text-muted-foreground">{note}</p>
    </CardContent>
  </Card>;
}
