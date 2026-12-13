import type { PublicationWeeksJson } from "./publication-weeks-json";

type Row = Extract<PublicationWeeksJson, { state: "weeks" }>["weeks"][number];

export type SeriesKey = "views" | "publications" | "newChats" | "sales";
export type MarkerShape = "circle" | "square" | "triangle" | "diamond";

/** Legend order, which is also the order of every list of series. */
export const seriesOrder: readonly SeriesKey[] = ["views", "publications", "newChats", "sales"];
export const seriesMarker: Readonly<Record<SeriesKey, MarkerShape>> = { views: "circle", publications: "square", newChats: "triangle", sales: "diamond" };

export const seriesValue = (week: Row, key: SeriesKey): number | null =>
  key === "views" ? week.views : key === "publications" ? week.publications.total : key === "newChats" ? week.newChats : week.sales;

export type ChartInput = Readonly<{
  weeks: readonly Row[];
  /** The series present, in any order. */
  series: readonly SeriesKey[];
  width: number;
  height: number;
  narrow: boolean;
  /** The minimum width of a week's hit column. */
  minHit: number;
  /** The minimum vertical distance between two end labels. */
  endLabelGap: number;
}>;

export type ChartPoint = Readonly<{ x: number; y: number | null }>;
export type ChartSeries = Readonly<{
  key: SeriesKey;
  marker: MarkerShape;
  points: readonly ChartPoint[];
  /** Runs of consecutive points with a value. */
  segments: readonly (readonly { x: number; y: number }[])[];
  endLabel: Readonly<{ y: number }> | null;
}>;
export type ChartColumn = Readonly<{ x: number; width: number; height: number }>;
export type ChartLayout = Readonly<{ series: readonly ChartSeries[]; columns: readonly ChartColumn[] }>;

/** Each series runs from its lowest week (bottom) to its highest (top); one that never changes sits at mid height. */
function scale(values: readonly (number | null)[], height: number): (number | null)[] {
  const present = values.filter((value): value is number => value !== null);
  const low = Math.min(...present);
  const high = Math.max(...present);
  return values.map((value) => value === null ? null : high === low ? height / 2 : height * (1 - (value - low) / (high - low)));
}

function segmentsOf(points: readonly ChartPoint[]) {
  const segments: { x: number; y: number }[][] = [];
  let current: { x: number; y: number }[] | null = null;
  for (const point of points) {
    if (point.y === null) { current = null; continue; }
    if (!current) { current = []; segments.push(current); }
    current.push({ x: point.x, y: point.y });
  }
  return segments;
}

/** Sorted by position, pushes labels down to the minimum gap and, if the last leaves the plot, back up. */
function spreadLabels(wanted: readonly number[], gap: number, height: number): number[] {
  const order = wanted.map((y, index) => ({ y, index })).sort((first, second) => first.y - second.y || first.index - second.index);
  for (let at = 1; at < order.length; at++) order[at]!.y = Math.max(order[at]!.y, order[at - 1]!.y + gap);
  const last = order.length - 1;
  if (last >= 0 && order[last]!.y > height) {
    order[last]!.y = height;
    for (let at = last - 1; at >= 0; at--) order[at]!.y = Math.min(order[at]!.y, order[at + 1]!.y - gap);
  }
  const placed: number[] = [];
  for (const { y, index } of order) placed[index] = Math.max(0, y);
  return placed;
}

export function weekChartLayout(input: ChartInput): ChartLayout {
  const { weeks, width, height } = input;
  const step = weeks.length > 1 ? width / (weeks.length - 1) : 0;
  const xs = weeks.map((_, index) => index * step);
  const keys = seriesOrder.filter((key) => input.series.includes(key));
  const built = keys.map((key) => {
    const ys = scale(weeks.map((week) => seriesValue(week, key)), height);
    const points = ys.map((y, index) => ({ x: xs[index]!, y }));
    return { key, points, lastY: [...ys].reverse().find((y): y is number => y !== null) ?? null };
  });
  const labelled = built.filter((item) => item.lastY !== null);
  const spread = input.narrow ? [] : spreadLabels(labelled.map((item) => item.lastY!), input.endLabelGap, height);
  const series = built.map((item): ChartSeries => {
    const at = labelled.indexOf(item);
    return { key: item.key, marker: seriesMarker[item.key], points: item.points, segments: segmentsOf(item.points), endLabel: input.narrow || at < 0 ? null : { y: spread[at]! } };
  });
  const columnWidth = Math.max(step, input.minHit);
  const columns = xs.map((x): ChartColumn => ({ x: x - columnWidth / 2, width: columnWidth, height }));
  return { series, columns };
}
