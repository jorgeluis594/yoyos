/** The pause of «Respuestas automáticas» as both apps type it: a whole number and a unit, stored in minutes. */
export type PauseUnit = "minutes" | "hours";
export type PauseInput = Readonly<{ value: string; unit: PauseUnit }>;

/** The largest unit that says the stored minutes with a whole number: 120 is «2 horas», 90 is «90 minutos». */
export function pauseInputOf(minutes: number): PauseInput {
  return minutes % 60 === 0 ? { value: String(minutes / 60), unit: "hours" } : { value: String(minutes), unit: "minutes" };
}

/** Null for what is not a whole number, or falls outside 1 minute to 24 hours. */
export function pauseMinutesOf({ value, unit }: PauseInput): number | null {
  const typed = value.trim();
  if (!/^\d+$/.test(typed)) return null;
  const minutes = Number(typed) * (unit === "hours" ? 60 : 1);
  return minutes >= 1 && minutes <= 1440 ? minutes : null;
}
