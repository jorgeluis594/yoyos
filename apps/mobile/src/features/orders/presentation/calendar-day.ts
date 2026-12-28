const pad = (value: number) => String(value).padStart(2, "0");

const isMidnightUtc = (date: Date) => date.getTime() % 86_400_000 === 0;

/**
 * The calendar day a picker delivers as a Date. Android hands over the chosen day as midnight UTC, while a picker that works in the device zone hands over a moment of that local day; the first is read in UTC and the second in the device zone, so the day never shifts whatever the zone is.
 */
export const calendarDay = (date: Date) => isMidnightUtc(date)
  ? `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
  : `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** The moment shown to the picker for a stored day: noon of that day in the device zone, which is the same day in UTC for every zone the product's customers use. */
export const pickerDate = (day: string) => new Date(`${day}T12:00:00`);

/** The moment the picker opens on: the stored day, or today in the device zone when the field is empty. */
export const initialPickerDate = (day: string, now: Date) => pickerDate(day || calendarDay(now));
