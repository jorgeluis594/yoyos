import { salesTimeZone } from "@shared/orders-date";

const months = {
  es: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"],
  pt: ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"],
} as const;

function limaParts(instant: Date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: salesTimeZone, year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(instant).map((part) => [part.type, part.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), time: `${parts.hour}:${parts.minute}` };
}

export type UpdateTime = Readonly<{ today: boolean; date: string; time: string }>;

/** «2 dic 2026» and «06:10» in America/Lima, never the browser's zone; `today` says whether the instant is the current Lima day. */
export function describeUpdate(instant: Date, now: Date, language: string): UpdateTime {
  const at = limaParts(instant);
  const current = limaParts(now);
  const names = months[language.startsWith("pt") ? "pt" : "es"];
  return { today: at.year === current.year && at.month === current.month && at.day === current.day, date: `${at.day} ${names[at.month - 1]} ${at.year}`, time: at.time };
}
