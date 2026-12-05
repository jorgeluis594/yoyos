import { useTranslation } from "react-i18next";
import { cn } from "@core/app/lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@core/app/components/ui/table";
import { MetricHeading } from "./metric-help";
import type { PublicationWeeksJson } from "./publication-weeks-json";
import { formatBreakdown, formatCount, formatPercent, formatWeekTitle, noValue } from "./week-labels";
import type { WeekSelection } from "./use-week-selection";

type Row = Extract<PublicationWeeksJson, { state: "weeks" }>["weeks"][number];

/** The faint warm tint of the selected row; the fixed first cell takes the same solid colour. */
const tint = "bg-[color-mix(in_oklab,var(--accent)_45%,var(--card))]";
/** Keeps the whole selected row tinted while the pointer is on it (the base row hover would otherwise win). */
const hoverTint = "hover:bg-[color-mix(in_oklab,var(--accent)_45%,var(--card))]";
const numeric = "text-right tabular-nums";

type Props = Readonly<{
  /** Oldest first; the table shows them newest first. */
  weeks: readonly Row[];
  viewsShown: boolean;
  /** The returning customers count as new chats for a while after the link: the Chats nuevos definition says so. */
  linkNoticeShown: boolean;
  selection: WeekSelection;
  onSelect: (index: number) => void;
  onClear: () => void;
}>;

export function PublicationWeeksTable({ weeks, viewsShown, linkNoticeShown, selection, onSelect, onClear }: Props) {
  const { t, i18n } = useTranslation();
  const head = "font-normal text-muted-foreground";
  const newestFirst = weeks.map((week, index) => ({ week, index })).reverse();
  return (
    <Table className="min-w-[44rem]">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col" className={cn(head, "sticky left-0 z-10 bg-card")}>{t("publicationWeeks.weekColumn")}</TableHead>
          <TableHead scope="col" className={head}><MetricHeading metric={t("publicationWeeks.series.publications")}>{t("publicationWeeks.help.publications")}</MetricHeading></TableHead>
          {viewsShown && <TableHead scope="col" className={cn(head, numeric)}><MetricHeading metric={t("publicationWeeks.series.views")} align="end">{t("publicationWeeks.help.views")}</MetricHeading></TableHead>}
          <TableHead scope="col" className={cn(head, numeric)}><MetricHeading metric={t("publicationWeeks.series.newChats")} align="end">{t("publicationWeeks.help.newChats")}{linkNoticeShown && <>{" "}{t("publicationWeeks.help.link")}</>}</MetricHeading></TableHead>
          <TableHead scope="col" className={cn(head, numeric)}><MetricHeading metric={t("publicationWeeks.series.sales")} align="end">{t("publicationWeeks.help.sales")}</MetricHeading></TableHead>
          <TableHead scope="col" className={cn(head, numeric)}><MetricHeading metric={t("publicationWeeks.series.salesPerChat")} align="end">{t("publicationWeeks.help.salesPerChat")}</MetricHeading></TableHead>
        </TableRow>
      </TableHeader>
      <TableBody onPointerLeave={(event) => { if (event.pointerType !== "touch") onClear(); }}>
        {newestFirst.map(({ week, index }) => {
          const selected = selection?.index === index;
          const breakdown = formatBreakdown(week.publications.byKind, t);
          return (
            <TableRow key={week.label.week} data-week-index={index} data-selected={selected ? "true" : undefined} onPointerEnter={(event) => { if (event.pointerType !== "touch") onSelect(index); }} className={cn("hover:bg-transparent", selected && cn(tint, hoverTint))}>
              <TableHead scope="row" className={cn("sticky left-0 z-10", selected ? tint : "bg-card")}>{formatWeekTitle(week.label, t, i18n.language)}</TableHead>
              <TableCell>{week.publications.total}{breakdown && <>{" "}<span className="text-muted-foreground">({breakdown})</span></>}</TableCell>
              {viewsShown && <TableCell className={numeric}>{week.views === null ? noValue : formatCount(week.views, i18n.language)}</TableCell>}
              <TableCell className={numeric}>{formatCount(week.newChats, i18n.language)}</TableCell>
              <TableCell className={numeric}>{formatCount(week.sales, i18n.language)}</TableCell>
              <TableCell className={numeric}>{week.salesPerChat === null ? noValue : formatPercent(week.salesPerChat, i18n.language)}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
