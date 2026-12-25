import { useTranslation } from "react-i18next";
import { arrivalDate, type TransitDays } from "@shared/dispatch-days";
import type { DispatchDate } from "@shared/dispatch-date";
import { FieldDescription, FieldError } from "@core/app/components/ui/field";
import { ToggleGroup, ToggleGroupItem } from "@core/app/components/ui/toggle-group";

/** «jue 31 dic»: a calendar day, so it is read in UTC and never moves with the reader's time zone. */
export function formatDispatchDay(day: DispatchDate, language: string): string {
  const parts = new Intl.DateTimeFormat(language.startsWith("pt") ? "pt-BR" : "es-PE", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
    .formatToParts(new Date(`${day}T00:00:00.000Z`));
  return (["weekday", "day", "month"] as const).map(type => parts.find(part => part.type === type)?.value.replace(".", "")).join(" ");
}

const noDay = "none";

/**
 * «Día de despacho»: one button per offered day, plus the saved day when it is not among them, and «Sin día» for a seller.
 * With a day and a transit time it says when the order arrives.
 */
export function DispatchDayField({ id, days, savedDay = null, transitDays, value, onChange, allowNone = false, error, disabled = false }: Readonly<{
  id: string; days: readonly DispatchDate[]; savedDay?: DispatchDate | null; transitDays: TransitDays | null;
  value: DispatchDate | null; onChange: (day: DispatchDate | null) => void; allowNone?: boolean; error?: string; disabled?: boolean;
}>) {
  const { t, i18n } = useTranslation();
  const offered = [...new Set([...days, ...savedDay ? [savedDay] : [], ...value ? [value] : []])].sort();
  const choices = [...offered.map(day => ({ value: day as string, label: formatDispatchDay(day, i18n.language) })),
    ...allowNone ? [{ value: noDay, label: t("dispatchDay.none") }] : []];
  // A buyer has nothing marked until they choose; a seller without a day has «Sin día» marked.
  const selected = value ?? (allowNone ? noDay : "");
  return <div className="flex min-w-0 flex-col gap-2">
    <span id={`${id}-label`} data-slot="label" className="text-sm font-medium">{t("dispatchDay.label")}</span>
    <ToggleGroup type="single" variant="outline" value={selected} disabled={disabled} aria-labelledby={`${id}-label`} aria-describedby={error ? `${id}-error` : undefined}
      className="w-full flex-wrap" onValueChange={next => { if (next) onChange(next === noDay ? null : next as DispatchDate); }}>
      {choices.map(choice => <ToggleGroupItem key={choice.value} value={choice.value} aria-invalid={error ? true : undefined} className="min-h-touch px-3">
        {choice.label}
      </ToggleGroupItem>)}
    </ToggleGroup>
    {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    {value && transitDays !== null && <FieldDescription role="status">{t("dispatchDay.arrival", { date: formatDispatchDay(arrivalDate(value, transitDays), i18n.language) })}</FieldDescription>}
  </div>;
}
