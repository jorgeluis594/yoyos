import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { cn } from "@core/app/lib/utils";
import type { PublicationWeeksJson } from "./publication-weeks-json";
import { seriesMarker, seriesOrder, seriesValue, weekChartLayout, type MarkerShape, type SeriesKey } from "./week-chart-layout";
import { formatCount, formatPercent, formatShortWeek, formatWeekTitle, noValue } from "./week-labels";
import type { WeekSelection } from "./use-week-selection";

type Row = Extract<PublicationWeeksJson, { state: "weeks" }>["weeks"][number];

const colors: Record<SeriesKey, { stroke: string; fill: string }> = {
  views: { stroke: "stroke-chart-views", fill: "fill-chart-views" },
  publications: { stroke: "stroke-chart-publications", fill: "fill-chart-publications" },
  newChats: { stroke: "stroke-chart-chats", fill: "fill-chart-chats" },
  sales: { stroke: "stroke-chart-sales", fill: "fill-chart-sales" },
};

const touchTarget = 48;
const markerSize = 5;
const plotPadding = { top: 16, left: 16, rightWide: 136, rightNarrow: 24, axis: 32 };
const narrowBelow = 520;
const tooltipWidth = 208;
const fallbackWidth = 640;

/** A series' marker, drawn around (0, 0) so the plot, the legend and the tooltip share the shape. */
function MarkerPath({ shape, className }: { shape: MarkerShape; className?: string }) {
  const s = markerSize;
  if (shape === "circle") return <circle r={s - 0.5} className={className} />;
  if (shape === "square") return <rect x={-s + 0.5} y={-s + 0.5} width={2 * s - 1} height={2 * s - 1} className={className} />;
  if (shape === "triangle") return <polygon points={`0,${-s - 0.5} ${s + 0.5},${s - 0.5} ${-s - 0.5},${s - 0.5}`} className={className} />;
  return <polygon points={`0,${-s - 1} ${s + 1},0 0,${s + 1} ${-s - 1},0`} className={className} />;
}

function SeriesMarker({ series, shape, line = false }: { series: SeriesKey; shape: MarkerShape; line?: boolean }) {
  return (
    <svg aria-hidden="true" width={line ? 28 : 14} height="14" viewBox={line ? "-14 -7 28 14" : "-7 -7 14 14"} className="shrink-0" data-series={series} data-marker={shape}>
      {line && <line x1="-14" x2="14" y1="0" y2="0" strokeWidth="2" className={colors[series].stroke} />}
      <MarkerPath shape={shape} className={cn(colors[series].fill, "stroke-card")} />
    </svg>
  );
}

function valueText(week: Row, key: SeriesKey, language: string) {
  const value = seriesValue(week, key);
  return value === null ? noValue : formatCount(value, language);
}

const ventasPorChat = (week: Row, language: string) => week.salesPerChat === null ? noValue : formatPercent(week.salesPerChat, language);

export function weekAnnouncement(week: Row, series: readonly SeriesKey[], t: TFunction, language: string) {
  const parts = series.map((key) => `${t(`publicationWeeks.series.${key}`)} ${valueText(week, key, language)}`);
  parts.push(`${t("publicationWeeks.series.salesPerChat")} ${ventasPorChat(week, language)}`);
  return `${formatWeekTitle(week.label, t, language)}: ${parts.join(", ")}`;
}

function Legend({ series }: { series: readonly SeriesKey[] }) {
  const { t } = useTranslation();
  return (
    <ul data-slot="week-legend" className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
      {series.map((key) => (
        <li key={key} data-series={key} className="flex items-center gap-2">
          <SeriesMarker series={key} shape={seriesMarker[key]} line />
          {t(`publicationWeeks.series.${key}`)}
        </li>
      ))}
    </ul>
  );
}

function Tooltip({ week, series, left, top }: { week: Row; series: readonly SeriesKey[]; left: number; top: number }) {
  const { t, i18n } = useTranslation();
  return (
    <div data-slot="week-tooltip" aria-hidden="true" style={{ left, top, width: tooltipWidth }} className="absolute z-10 rounded-md border border-border bg-popover p-3 text-sm text-popover-foreground shadow-md">
      <p data-slot="week-tooltip-title" className="font-semibold">{formatWeekTitle(week.label, t, i18n.language)}</p>
      <ul className="mt-2 flex flex-col gap-1.5">
        {series.map((key) => (
          <li key={key} data-slot="week-tooltip-row" data-series={key} className="flex items-center gap-2">
            <SeriesMarker series={key} shape={seriesMarker[key]} />
            <span className="min-w-0 flex-1">{t(`publicationWeeks.series.${key}`)}</span>{" "}
            <span className="tabular-nums">{valueText(week, key, i18n.language)}</span>
          </li>
        ))}
      </ul>
      <p data-slot="week-tooltip-footer" className="mt-2 flex justify-between gap-2 border-t border-border pt-2 text-muted-foreground">
        <span>{t("publicationWeeks.series.salesPerChat")}</span>{" "}
        <span className="tabular-nums">{ventasPorChat(week, i18n.language)}</span>
      </p>
    </div>
  );
}

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallbackWidth);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => { if (entry && entry.contentRect.width > 0) setWidth(entry.contentRect.width); });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

type Props = Readonly<{
  weeks: readonly Row[];
  viewsShown: boolean;
  selection: WeekSelection;
  onSelect: (index: number, via?: "pointer" | "keyboard") => void;
  onClear: () => void;
  onEnter: (newest: number) => void;
  onLeave: () => void;
}>;

export function PublicationWeeksChart({ weeks, viewsShown, selection, onSelect, onClear, onEnter, onLeave }: Props) {
  const { t, i18n } = useTranslation();
  const helpId = useId();
  const [sizeRef, width] = useWidth();
  const series = seriesOrder.filter((key) => viewsShown || key !== "views");
  const narrow = width < narrowBelow;
  const plotWidth = width - plotPadding.left - (narrow ? plotPadding.rightNarrow : plotPadding.rightWide);
  const plotHeight = narrow ? 220 : 280;
  const layout = weekChartLayout({ weeks, series, width: plotWidth, height: plotHeight, narrow, minHit: touchTarget, endLabelGap: 18 });
  const selected = selection ? weeks[selection.index] : undefined;
  const selectedX = selection ? layout.columns[selection.index]!.x + layout.columns[selection.index]!.width / 2 : 0;

  function onKeyDown(event: KeyboardEvent) {
    const last = weeks.length - 1;
    const current = selection?.index ?? last;
    const next = event.key === "ArrowLeft" ? Math.max(0, current - 1) : event.key === "ArrowRight" ? Math.min(last, current + 1) : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (event.key === "Escape") { event.preventDefault(); onClear(); return; }
    if (next === null) return;
    event.preventDefault();
    onSelect(next, "keyboard");
  }

  const tooltipLeft = selected ? Math.min(Math.max(0, selectedX + plotPadding.left + (selectedX > plotWidth / 2 ? -tooltipWidth - 12 : 12)), Math.max(0, width - tooltipWidth)) : 0;

  return (
    <div className="flex flex-col gap-4">
      <Legend series={series} />
      <div
        data-slot="week-chart"
        role="application"
        tabIndex={0}
        aria-label={t("publicationWeeks.chartLabel")}
        aria-describedby={helpId}
        onKeyDown={onKeyDown}
        onFocus={() => onEnter(weeks.length - 1)}
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) onLeave(); }}
        className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        <span id={helpId} className="sr-only">{t("publicationWeeks.chartHelp")}</span>
        <div ref={sizeRef} onPointerLeave={(event) => { if (event.pointerType !== "touch") onClear(); }} className="relative w-full touch-pan-y">
          <svg aria-hidden="true" width={width} height={plotHeight + plotPadding.top + plotPadding.axis} viewBox={`0 0 ${width} ${plotHeight + plotPadding.top + plotPadding.axis}`} className="block max-w-full select-none">
            <g transform={`translate(${plotPadding.left} ${plotPadding.top})`}>
              {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
                <line key={fraction} x1="0" x2={plotWidth} y1={plotHeight * fraction} y2={plotHeight * fraction} strokeDasharray="3 4" className="stroke-border" />
              ))}
              {selection && <line data-slot="week-guide" data-week-index={selection.index} x1={selectedX} x2={selectedX} y1="0" y2={plotHeight} strokeWidth="1" className="stroke-muted-foreground" />}
              {layout.series.map((item) => (
                <g key={item.key} data-line={item.key}>
                  {item.segments.map((segment, at) => segment.length > 1 && (
                    <polyline key={at} points={segment.map((point) => `${point.x},${point.y}`).join(" ")} fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" className={colors[item.key].stroke} />
                  ))}
                  {item.points.map((point, at) => point.y !== null && (
                    <g key={at} transform={`translate(${point.x} ${point.y})${selection?.index === at ? " scale(1.3)" : ""}`}>
                      <MarkerPath shape={item.marker} className={cn(colors[item.key].fill, "stroke-card")} />
                    </g>
                  ))}
                  {item.endLabel && <text x={plotWidth + 14} y={item.endLabel.y} dominantBaseline="central" className="fill-foreground text-xs">{t(`publicationWeeks.series.${item.key}`)}</text>}
                </g>
              ))}
              <g data-slot="week-axis">
                {weeks.map((week, at) => (narrow && (weeks.length - 1 - at) % 2 === 1) ? null : (
                  <text key={week.label.week} x={layout.series[0]!.points[at]!.x} y={plotHeight + 24} textAnchor="middle" className={cn("fill-muted-foreground text-xs", selection?.index === at && "fill-foreground font-medium")}>{formatShortWeek(week.label, i18n.language)}</text>
                ))}
              </g>
              {layout.columns.map((column, at) => (
                <rect key={at} data-slot="week-hit" data-week-index={at} x={column.x} y="0" width={column.width} height={column.height} fill="transparent" onPointerEnter={(event) => { if (event.pointerType !== "touch") onSelect(at); }} />
              ))}
            </g>
          </svg>
          {selected && <Tooltip week={selected} series={series} left={tooltipLeft} top={plotPadding.top} />}
        </div>
        <div role="status" aria-live="polite" data-slot="week-announcement" className="sr-only">{selection?.via === "keyboard" && selected ? weekAnnouncement(selected, series, t, i18n.language) : ""}</div>
      </div>
    </div>
  );
}
