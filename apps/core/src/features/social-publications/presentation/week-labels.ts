import type { TFunction } from "i18next";
import type { PublicationWeeksJson } from "./publication-weeks-json";

export type WeekLabelJson = Extract<PublicationWeeksJson, { state: "not_enough_weeks" }>["availableFrom"];
type ByKind = Extract<PublicationWeeksJson, { state: "weeks" }>["weeks"][number]["publications"]["byKind"];

export const shortMonths = {
  es: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"],
  pt: ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"],
} as const;
const mondays = { es: "lunes", pt: "segunda-feira" } as const;
const kindOrder = ["live", "video", "photo", "story", "status"] as const;

const languageOf = (language: string) => (language.startsWith("pt") ? "pt" : "es");

/** "9 nov", or "28 dic 2026" when the week needs its year. The label's week is a Monday, a plain calendar day. */
function dayAndMonth(label: WeekLabelJson, language: string, withYear: boolean) {
  const [year, month, day] = label.week.split("-").map(Number) as [number, number, number];
  const text = `${day} ${shortMonths[languageOf(language)][month - 1]}`;
  return withYear ? `${text} ${year}` : text;
}

export function formatShortWeek(label: WeekLabelJson, language: string) {
  return dayAndMonth(label, language, false);
}

export function formatWeekTitle(label: WeekLabelJson, t: TFunction, language: string) {
  return t("publicationWeeks.weekOf", { date: dayAndMonth(label, language, label.withYear) });
}

/** "lunes 14 dic": the Monday from which the numbers appear. */
export function formatAvailableFrom(label: WeekLabelJson, language: string) {
  return `${mondays[languageOf(language)]} ${dayAndMonth(label, language, label.withYear)}`;
}

/** "2 lives · 3 videos · 4 estados": formats with zero are omitted. */
export function formatBreakdown(byKind: ByKind, t: TFunction) {
  return kindOrder.filter((kind) => byKind[kind] > 0).map((kind) => t(`publicationWeeks.kind.${kind}`, { count: byKind[kind] })).join(" · ");
}

/** Thousands are grouped with a no-break space in Spanish (4 600) and a dot in Portuguese (4.600). */
export function formatCount(value: number, language: string) {
  const separator = languageOf(language) === "pt" ? "." : " ";
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}

export function formatPercent(value: number, language: string) {
  return `${formatCount(value, language)}${languageOf(language) === "pt" ? "%" : " %"}`;
}

export const noValue = "—";
