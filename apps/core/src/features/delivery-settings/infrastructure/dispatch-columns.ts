/** The two columns of an option's dispatch plan; the check constraint keeps the weekdays empty exactly when there is no transit time. */
export function dispatchFromColumns(row: Readonly<{ dispatchWeekdays: readonly number[]; transitDays: number | null }>) {
  return row.transitDays === null ? null : { weekdays: row.dispatchWeekdays, transitDays: row.transitDays };
}
