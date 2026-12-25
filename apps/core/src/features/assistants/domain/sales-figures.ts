import { averageCents, roundHalfUp } from "@core/src/shared/domain/cents";

export type Share = Readonly<{ kind: "percent"; value: number }> | Readonly<{ kind: "under_one" }>;

/** A share rounded half up to the whole percent, or «menos de 1%» below 0.5%; shares are rounded one by one and never adjusted to 100. */
export function sharePercent(part: number, whole: number): Share {
  if (part > 0 && whole > 0 && part * 200 < whole) return { kind: "under_one" };
  return { kind: "percent", value: whole === 0 ? 0 : roundHalfUp(part * 100, whole) };
}

export type Comparison =
  | Readonly<{ kind: "same" }>
  | Readonly<{ kind: "more" | "less"; difference: number; percent: number | "under_one" | null }>;

/** This period minus the previous one: the difference in cents (always positive; `kind` gives the direction) and a percent of the previous figure, half up. */
export function compareFigure(current: number, previous: number): Comparison {
  if (current === previous) return { kind: "same" };
  const difference = Math.abs(current - previous);
  const percent = previous === 0 ? null : roundHalfUp(difference * 100, Math.abs(previous));
  return { kind: current > previous ? "more" : "less", difference, percent: percent === 0 ? "under_one" : percent };
}

/** The ticket comparison uses the two rounded averages, so the figures shown and their difference reconcile. */
export const compareAverages = (current: Readonly<{ totalCents: number; orders: number }>, previous: Readonly<{ totalCents: number; orders: number }>): Comparison =>
  compareFigure(averageCents(current.totalCents, current.orders), averageCents(previous.totalCents, previous.orders));

export const counted = (count: number, singular: string, plural: string): string => `${count} ${count === 1 ? singular : plural}`;
