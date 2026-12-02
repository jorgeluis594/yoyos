import { expect, test } from "vitest";
import { weekChartLayout, type ChartInput } from "./week-chart-layout";
import type { PublicationWeeksJson } from "./publication-weeks-json";

type Row = Extract<PublicationWeeksJson, { state: "weeks" }>["weeks"][number];
const row = (index: number, values: Partial<Pick<Row, "views" | "newChats" | "sales">> & { total?: number } = {}): Row => ({
  label: { week: `2026-10-${String(5 + index * 7).padStart(2, "0")}`, withYear: false },
  publications: { total: values.total ?? 1, byKind: { live: 0, video: values.total ?? 1, photo: 0, story: 0, status: 0 } },
  views: values.views === undefined ? 100 : values.views,
  newChats: values.newChats ?? 1,
  sales: values.sales ?? 1,
  salesPerChat: 100,
});
const input = (weeks: Row[], extra: Partial<ChartInput> = {}): ChartInput => ({
  weeks, series: ["views", "publications", "newChats", "sales"], width: 600, height: 200, narrow: false, minHit: 48, endLabelGap: 16, ...extra,
});
const series = (layout: ReturnType<typeof weekChartLayout>, key: string) => layout.series.find((item) => item.key === key)!;

test("places each series' highest week at the top and lowest at the bottom, even at 0", () => {
  const layout = weekChartLayout(input([row(0, { sales: 0 }), row(1, { sales: 5 }), row(2, { sales: 2 })]));
  expect(series(layout, "sales").points.map((point) => point.y)).toEqual([200, 0, 80]);
  expect(series(layout, "sales").points.map((point) => point.x)).toEqual([0, 300, 600]);
});

test("draws a series with the same value every week flat at mid height", () => {
  const layout = weekChartLayout(input([row(0, { newChats: 7 }), row(1, { newChats: 7 }), row(2, { newChats: 7 })]));
  expect(series(layout, "newChats").points.map((point) => point.y)).toEqual([100, 100, 100]);
});

test("splits the views line at weeks without views", () => {
  const layout = weekChartLayout(input([row(0, { views: 10 }), row(1, { views: 20 }), row(2, { views: null }), row(3, { views: 30 }), row(4, { views: null })]));
  const views = series(layout, "views");
  expect(views.points.map((point) => point.y === null)).toEqual([false, false, true, false, true]);
  expect(views.segments.map((segment) => segment.length)).toEqual([2, 1]);
  expect(views.marker).toBe("circle");
});

test("separates overlapping end labels keeping the highest on top", () => {
  const weeks = [row(0, { views: 0, total: 0, newChats: 0, sales: 0 }), row(1, { views: 10, total: 10, newChats: 10, sales: 10 })];
  const layout = weekChartLayout(input(weeks, { endLabelGap: 20 }));
  const ys = layout.series.map((item) => item.endLabel!.y);
  expect(ys).toEqual([0, 20, 40, 60]);
  const lowest = weekChartLayout(input([row(1, { views: 10, total: 10, newChats: 10, sales: 10 }), row(0, { views: 0, total: 0, newChats: 0, sales: 0 })], { endLabelGap: 20 }));
  expect(lowest.series.map((item) => item.endLabel!.y)).toEqual([140, 160, 180, 200]);
});

test("separates end labels by value order, not by legend order", () => {
  const weeks = [row(0, { views: 0, total: 0, newChats: 0, sales: 0 }), row(1, { views: 5, total: 9, newChats: 10, sales: 4 })];
  const labels = weekChartLayout(input(weeks, { endLabelGap: 10 })).series.map((item) => ({ key: item.key, y: item.endLabel!.y }));
  const byTop = [...labels].sort((first, second) => first.y - second.y).map((item) => item.key);
  expect(byTop).toEqual(["newChats", "publications", "views", "sales"]);
  expect(labels.every((label) => label.y >= 0 && label.y <= 200)).toBe(true);
});

test("drops end labels in a narrow plot and keeps every marker", () => {
  const layout = weekChartLayout(input([row(0), row(1, { sales: 3 }), row(2, { sales: 2 })], { narrow: true }));
  expect(layout.series.every((item) => item.endLabel === null)).toBe(true);
  expect(series(layout, "sales").points).toHaveLength(3);
  expect(layout.series.map((item) => item.marker)).toEqual(["circle", "square", "triangle", "diamond"]);
});

test("omits a series that is not present", () => {
  const layout = weekChartLayout(input([row(0), row(1)], { series: ["publications", "newChats", "sales"] }));
  expect(layout.series.map((item) => item.key)).toEqual(["publications", "newChats", "sales"]);
});

test("gives each week a hit column at least the touch target wide", () => {
  const eight = Array.from({ length: 8 }, (_, index) => row(index));
  const layout = weekChartLayout(input(eight, { width: 300 }));
  expect(layout.columns).toHaveLength(8);
  expect(layout.columns.every((column) => column.width >= 48 && column.height === 200)).toBe(true);
  expect(layout.columns.map((column) => column.x + column.width / 2)).toEqual(layout.series[0]!.points.map((point) => point.x));
});
