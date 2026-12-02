import { Suspense, use } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Skeleton } from "@core/app/components/ui/skeleton";
import type { PublicationWeeksJson } from "./publication-weeks-json";
import { PublicationWeeksChart } from "./publication-weeks-chart";
import { PublicationWeeksTable } from "./publication-weeks-table";
import { useWeekSelection } from "./use-week-selection";
import { formatAvailableFrom } from "./week-labels";

export type PublicationWeeksScreenProps = {
  weeks: Promise<PublicationWeeksJson>;
  onRetry: () => void;
  retrying: boolean;
};

type Weeks = Extract<PublicationWeeksJson, { state: "weeks" }>;

function WeeksSkeleton() {
  const { t } = useTranslation();
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-section">
      <span className="sr-only">{t("publicationWeeks.loading")}</span>
      <div aria-hidden="true" className="flex flex-col gap-4">
        <Skeleton className="h-6 w-2/3 max-w-md" />
        <Skeleton className="h-72 w-full" />
        <div className="flex flex-col gap-2">{[0, 1, 2, 3, 4].map((row) => <Skeleton key={row} className="h-10 w-full" />)}</div>
      </div>
    </div>
  );
}

function Message({ children }: { children: string }) {
  return <p className="max-w-reader text-muted-foreground">{children}</p>;
}

function Footnote({ viewsShown, linkNoticeShown }: Pick<Weeks, "viewsShown" | "linkNoticeShown">) {
  const { t } = useTranslation();
  const lines: ("publications" | "views" | "newChats" | "sales" | "salesPerChat" | "link")[] = ["publications", ...(viewsShown ? ["views" as const] : []), "newChats", "sales", "salesPerChat", ...(linkNoticeShown ? ["link" as const] : [])];
  return (
    <ul data-slot="week-footnote" className="flex flex-col gap-1 text-sm text-muted-foreground">
      {lines.map((line) => <li key={line}>{t(`publicationWeeks.footnote.${line}`)}</li>)}
    </ul>
  );
}

function WeeksView({ weeks, viewsShown, linkNoticeShown }: Weeks) {
  const { t } = useTranslation();
  const { selection, select, clear, enter, leave } = useWeekSelection();
  return (
    <div className="flex flex-col gap-section">
      <section className="flex flex-col gap-4">
        <div>
          <h2 className="text-lg font-semibold">{t("publicationWeeks.chartTitle")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("publicationWeeks.chartNote")}</p>
        </div>
        <PublicationWeeksChart weeks={weeks} viewsShown={viewsShown} selection={selection} onSelect={select} onClear={clear} onEnter={enter} onLeave={leave} />
      </section>
      <PublicationWeeksTable weeks={weeks} viewsShown={viewsShown} selection={selection} onSelect={select} onClear={clear} />
      <Footnote viewsShown={viewsShown} linkNoticeShown={linkNoticeShown} />
    </div>
  );
}

function Failed({ onRetry, retrying }: Pick<PublicationWeeksScreenProps, "onRetry" | "retrying">) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-section">
      <Alert variant="destructive">
        <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
          {t("publicationWeeks.failed")}
          <Button type="button" variant="outline" disabled={retrying} aria-busy={retrying} onClick={onRetry}>
            {retrying && <Loader2 className="animate-spin" aria-hidden="true" />}
            {t("publicationWeeks.retry")}
          </Button>
        </AlertDescription>
      </Alert>
      {retrying && <WeeksSkeleton />}
    </div>
  );
}

// The stream's own timeout rejects the promise while the read budget is longer: a rejection is the failed state.
// Cached per promise because a component that suspends on its first render keeps no state.
const settled = new WeakMap<Promise<PublicationWeeksJson>, Promise<PublicationWeeksJson>>();
function neverRejecting(weeks: Promise<PublicationWeeksJson>) {
  let promise = settled.get(weeks);
  if (!promise) { promise = weeks.catch((): PublicationWeeksJson => ({ state: "failed" })); settled.set(weeks, promise); }
  return promise;
}

function WeeksContent({ weeks, onRetry, retrying }: PublicationWeeksScreenProps) {
  const { t, i18n } = useTranslation();
  const data = use(neverRejecting(weeks));
  if (data.state === "failed") return <Failed onRetry={onRetry} retrying={retrying} />;
  if (data.state === "no_publications") return <Message>{t("publicationWeeks.noPublications")}</Message>;
  if (data.state === "no_messages") return <Message>{t("publicationWeeks.noMessages")}</Message>;
  if (data.state === "not_enough_weeks") return <Message>{t("publicationWeeks.notEnoughWeeks", { date: formatAvailableFrom(data.availableFrom, i18n.language) })}</Message>;
  return <WeeksView {...data} />;
}

/** The weekly view: title and subtitle stay in every state; the loader's promise suspends only the body. */
export function PublicationWeeksScreen(props: PublicationWeeksScreenProps) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-section">
      <PageHeader>
        <PageHeader.Heading>
          <PageHeader.Title>{t("publicationWeeks.title")}</PageHeader.Title>
          <PageHeader.Description>{t("publicationWeeks.subtitle")}</PageHeader.Description>
        </PageHeader.Heading>
      </PageHeader>
      <Suspense fallback={<WeeksSkeleton />}>
        <WeeksContent {...props} />
      </Suspense>
    </div>
  );
}
