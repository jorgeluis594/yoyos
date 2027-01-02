import { Suspense, useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Await, Link, useFetcher, useLocation, useNavigate, useRevalidator } from "react-router";
import { MoreHorizontal } from "lucide-react";
import type { DiscountState } from "@shared/discounts";
import type { Currency } from "@shared/money";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { DataTable, DataTableSkeleton, type TableColumn } from "@core/app/components/ui/data-table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@core/app/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription } from "@core/app/components/ui/empty";
import { FilterBar } from "@core/app/components/ui/filter-bar";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Pagination, PaginationContent, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from "@core/app/components/ui/pagination";
import { QuickFilter, QuickFilterGroup } from "@core/app/components/ui/quick-filter";
import { TextLink } from "@core/app/components/ui/text-link";
import { SuccessToast } from "@core/app/components/ui/toast";
import type { DiscountListCriteria, DiscountPage, DiscountRow } from "@core/src/features/discounts/application/list-discounts";
import type { DiscountKind } from "@core/src/features/discounts/domain/discount";
import type { DiscountActionResult, ListActionBody } from "@core/src/features/discounts/presentation/discount-actions";
import { DiscountEmptyState } from "@core/src/features/discounts/presentation/discount-empty-state";
import { formatAmount, formatDay, reachText, valueText } from "@core/src/features/discounts/presentation/discount-format";
import { discountListPath } from "@core/src/features/discounts/presentation/discount-list-query";
import { discountPath, duplicatePath } from "@core/src/features/discounts/presentation/discount-paths";
import { useCheck } from "@core/src/features/discounts/presentation/use-check";
import type { DiscountNotice } from "@core/src/features/discounts/presentation/use-save-discount";

export type DiscountListData = Readonly<{
  /** Null when the list could not be read. */
  list: Promise<DiscountPage | null>;
  criteria: DiscountListCriteria;
  currency: Currency;
  listPath: string;
}>;

const stateBadge = { active: "success", scheduled: "info", off: "secondary", ended: "outline" } as const satisfies Record<DiscountState, string>;
const states = ["active", "scheduled", "off", "ended"] as const satisfies readonly DiscountState[];
const discountOf = (row: DiscountRow) => row.kind === "promotion" ? row.promotion : row.freeDelivery;

export function DiscountListScreen({ data }: Readonly<{ data: DiscountListData }>) {
  const { t } = useTranslation();
  const location = useLocation();
  const notice = (location.state as { notice?: DiscountNotice } | null)?.notice;
  const [noticeOpen, setNoticeOpen] = useState(Boolean(notice));

  return <div className="flex flex-col gap-6">
    <Suspense fallback={<><ListHeader /><ListSkeleton /></>}>
      <Await resolve={data.list}>{(list: DiscountPage | null) => <DiscountList list={list} data={data} />}</Await>
    </Suspense>
    {notice && <SuccessToast open={noticeOpen} onOpenChange={setNoticeOpen}>{t(`discounts.toasts.${notice.kind}.${notice.done}`)}</SuccessToast>}
  </div>;
}

/** The count and «Nuevo descuento» depend on the list, so they come with it. */
function ListHeader({ total, listPath, description }: Readonly<{ total?: number; listPath?: string; description?: string }>) {
  const { t } = useTranslation();
  return <PageHeader>
    <PageHeader.Heading>
      <PageHeader.Title>{t("discounts.title")}{total !== undefined && <PageHeader.Count>{total}</PageHeader.Count>}</PageHeader.Title>
      {description && <PageHeader.Description>{description}</PageHeader.Description>}
    </PageHeader.Heading>
    {listPath !== undefined && <PageHeader.Actions><NewDiscountMenu listPath={listPath} /></PageHeader.Actions>}
  </PageHeader>;
}

function NewDiscountMenu({ listPath }: Readonly<{ listPath: string }>) {
  const { t } = useTranslation();
  const location = useLocation();
  const state = { from: location.pathname + location.search };
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button type="button">{t("discounts.create")}</Button></DropdownMenuTrigger>
    <DropdownMenuContent>
      <DropdownMenuItem asChild><Link to={discountPath("promotion", listPath, "new")} state={state}>{t("discounts.newPromotion")}</Link></DropdownMenuItem>
      <DropdownMenuItem asChild><Link to={discountPath("free_delivery", listPath, "new")} state={state}>{t("discounts.newFreeDelivery")}</Link></DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}

function ListSkeleton() {
  const { t } = useTranslation();
  return <DataTableSkeleton columns={[{ id: "name", header: t("discounts.columns.name"), cell: () => null }, { id: "state", header: t("discounts.columns.state"), cell: () => null }]}
    caption={t("discounts.title")} />;
}

type Switching = Readonly<{ kind: DiscountKind; id: string; on: boolean; name: string }>;

/** Switching on or off: the question before switching off, the toast, the retry of a failure and the check of a lost answer. */
function useSwitch(listPath: string) {
  const fetcher = useFetcher<DiscountActionResult>();
  const { revalidate } = useRevalidator();
  const [asking, setAsking] = useState<Switching | null>(null);
  const [sent, setSent] = useState<Switching | null>(null);
  const [outcome, setOutcome] = useState<"done" | "failed" | "ended" | null>(null);
  const [verifying, setVerifying] = useState(false);
  // The notice closes without forgetting its outcome, so it keeps its tone and text while it leaves.
  const [dismissed, setDismissed] = useState(false);

  const [applied, setApplied] = useState<DiscountActionResult | undefined>(undefined);
  const result = fetcher.data;
  if (result && result !== applied) {
    setApplied(result);
    if (result.ok) setOutcome("done");
    else if (result.code === "IN_DOUBT") setVerifying(true);
    // Retrying can never switch an ended discount; the list reloads and shows it ended.
    else if (result.code === "DISCOUNT_ENDED") setOutcome("ended");
    else setOutcome("failed");
  }
  // The list reloads with the state core has.
  const onReached = useCallback(() => { setVerifying(false); void revalidate(); }, [revalidate]);
  useCheck(verifying ? `${listPath}?check=1` : null, onReached);

  const send = (next: Switching) => {
    setAsking(null); setOutcome(null); setDismissed(false); setSent(next);
    void fetcher.submit({ intent: "switch", kind: next.kind, id: next.id, on: next.on } satisfies ListActionBody, { method: "post", encType: "application/json" });
  };
  return {
    asking, sent, outcome, dismissed, verifying, busy: fetcher.state !== "idle" || verifying, send,
    request: (next: Switching) => next.on ? send(next) : setAsking(next),
    dismiss: () => setAsking(null),
    closeNotice: () => setDismissed(true),
  };
}

function DiscountList({ list, data: { criteria, currency, listPath } }: Readonly<{ list: DiscountPage | null; data: DiscountListData }>) {
  const { t } = useTranslation();
  const revalidator = useRevalidator();
  // Mounted whatever the list holds: the toast and «Reintentar» of the last row that left a filter stay.
  const switching = useSwitch(listPath);
  const { asking, sent } = switching;

  return <div className="flex flex-col">
    {!list ? <>
      <ListHeader listPath={listPath} />
      <div role="alert" className="mt-6 flex flex-wrap items-center gap-3 text-sm">{t("discounts.loadError")}
        <Button type="button" variant="outline" size="sm" disabled={revalidator.state !== "idle"} onClick={() => void revalidator.revalidate()}>{t("discounts.retry")}</Button></div>
    </> : list.isEmpty ? <>
      <ListHeader description={t("discounts.emptyState.lead")} />
      <div className="mt-6"><DiscountEmptyState listPath={listPath} currency={currency} /></div>
    </> : <>
      <ListHeader total={list.total} listPath={listPath} />
      <ListFilters criteria={criteria} counts={list.counts} listPath={listPath} />
      <div className="mt-6 flex flex-col gap-4">
        {list.total === 0 ? <Empty>
          <EmptyDescription>{t("discounts.noMatch")}</EmptyDescription>
          <EmptyContent><Button asChild variant="link"><Link to={listPath}>{t("discounts.showAll")}</Link></Button></EmptyContent>
        </Empty> : <DiscountTable list={list} listPath={listPath} switching={switching} />}
        {list.pages > 1 && <ListPages list={list} criteria={criteria} listPath={listPath} />}
      </div>
    </>}
    {list && <p className="mt-4 text-sm text-muted-foreground">{t("discounts.inStoreNote")}</p>}
    {switching.verifying && <p role="status" className="mt-4 text-sm text-muted-foreground">{t("discounts.verifying")}</p>}
    {asking && <Dialog open onOpenChange={(open) => { if (!open) switching.dismiss(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t(`discounts.off.${asking.kind}.title`, { name: asking.name })}</DialogTitle>
          <DialogDescription>{t(`discounts.off.${asking.kind}.body`)}</DialogDescription></DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={switching.dismiss}>{t(`discounts.off.${asking.kind}.keep`)}</Button>
          <Button type="button" onClick={() => switching.send(asking)}>{t(`discounts.off.${asking.kind}.confirm`)}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
    {sent && <SuccessToast open={switching.outcome !== null && !switching.dismissed} onOpenChange={(open) => { if (!open) switching.closeNotice(); }}
      tone={switching.outcome === "done" ? "success" : "error"} duration={switching.outcome === "done" ? 6000 : 12000}
      action={switching.outcome === "failed" ? { altText: t("discounts.retry"), element: <Button type="button" variant="outline" size="sm" onClick={() => switching.send(sent)}>{t("discounts.retry")}</Button> } : undefined}>
      {switching.outcome === "failed" ? t("discounts.switchFailed") : switching.outcome === "ended" ? t("discounts.switchEnded") : t(`discounts.toasts.${sent.kind}.${sent.on ? "on" : "off"}`)}
    </SuccessToast>}
  </div>;
}

/** The search by name and one state at a time; changing either returns to page 1. */
function ListFilters({ criteria: { search, state }, counts, listPath }: Readonly<{
  criteria: DiscountListCriteria; counts: DiscountPage["counts"]; listPath: string;
}>) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return <FilterBar key={search ?? ""} searchName="search" searchValue={search ?? ""} searchLabel={t("discounts.search")} submitLabel={t("discounts.searchSubmit")}
    placeholder={{ full: t("discounts.search"), short: t("discounts.searchShort") }} wrapAction
    hiddenFields={state === null ? [] : [{ name: "state", value: state }]}
    action={<QuickFilterGroup label={t("discounts.filters.label")} className="max-sm:flex max-sm:w-full">
      {states.map((value) => <QuickFilter key={value} pressed={state === value} count={counts[value]} label={t(`discounts.filters.${value}`)}
        onPressedChange={() => void navigate(discountListPath(listPath, { search, state: state === value ? null : value, page: 1 }))} />)}
    </QuickFilterGroup>} />;
}

function ListPages({ list, criteria, listPath }: Readonly<{ list: DiscountPage; criteria: DiscountListCriteria; listPath: string }>) {
  const { t } = useTranslation();
  const pagePath = (page: number) => discountListPath(listPath, { ...criteria, page });
  return <Pagination aria-label={t("discounts.pages")}>
    <PaginationContent>
      {list.page > 1 && <PaginationItem><PaginationPrevious asChild><Link to={pagePath(list.page - 1)}>{t("discounts.previous")}</Link></PaginationPrevious></PaginationItem>}
      <PaginationItem><PaginationLink asChild isActive size="default"><Link to={pagePath(list.page)}>{t("discounts.pageOf", { page: list.page, pages: list.pages })}</Link></PaginationLink></PaginationItem>
      {list.page < list.pages && <PaginationItem><PaginationNext asChild><Link to={pagePath(list.page + 1)}>{t("discounts.next")}</Link></PaginationNext></PaginationItem>}
    </PaginationContent>
  </Pagination>;
}

function DiscountTable({ list, listPath, switching }: Readonly<{ list: DiscountPage; listPath: string; switching: ReturnType<typeof useSwitch> }>) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  // Where the form returns to: this search, filter and page.
  const from = { from: location.pathname + location.search };

  const columns: readonly TableColumn<DiscountRow>[] = [
    { id: "name", header: t("discounts.columns.name"), mobile: "title", cell: (row) => <div className="flex flex-col items-start">
      <TextLink asChild className="break-words"><Link to={discountPath(row.kind, listPath, discountOf(row).id)} state={from}>{discountOf(row).name}</Link></TextLink>
      <span className="text-xs text-muted-foreground">{row.kind === "promotion"
        ? valueText(row.promotion.value, i18n.language, t)
        : t("discounts.minimumValue", { amount: formatAmount({ amount: row.freeDelivery.minimum, currency: row.freeDelivery.currency }, i18n.language) })}</span>
      {row.kind === "promotion" && row.unreachedProducts > 0 && <span className="text-sm text-[var(--warning)]">{t("discounts.unreached", { count: row.unreachedProducts })}</span>}
    </div> },
    { id: "reach", header: t("discounts.columns.reach"), mobile: "description", cell: (row) => {
      if (row.kind === "promotion") return reachText({ kind: "products", count: row.promotion.productIds.length }, t);
      const { zones } = row.freeDelivery;
      return reachText(zones.kind === "all" ? { kind: "all_zones" } : { kind: "zones", count: zones.zoneIds.length }, t);
    } },
    { id: "dates", header: t("discounts.columns.dates"), mobile: "description", cell: (row) => {
      const { startsOn, endsOn } = discountOf(row);
      const start = formatDay(startsOn, i18n.language);
      return endsOn === null ? t("discounts.openEnded", { start }) : t("discounts.dateRange", { start, end: formatDay(endsOn, i18n.language) });
    } },
    // The phone layout puts a value in the right column of its row; the badge follows the other values to the right.
    { id: "state", header: t("discounts.columns.state"), mobile: "value", cell: (row) => <Badge variant={stateBadge[row.state]} className="justify-self-end">{t(`discounts.states.${row.state}`)}</Badge> },
    { id: "orders", header: t("discounts.columns.orders"), mobile: "description", align: "right", cell: (row) => row.orders },
    { id: "actions", header: <span className="sr-only">{t("discounts.columns.actions")}</span>, mobile: "actions", align: "right", cell: (row) => {
      const { id, name } = discountOf(row);
      const href = discountPath(row.kind, listPath, id);
      const ended = row.state === "ended";
      const on = row.state === "off";
      return <DropdownMenu>
        <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" aria-label={t("discounts.actionsOf", { name })}><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem asChild><Link to={href} state={from}>{t(ended ? "discounts.view" : "discounts.edit")}</Link></DropdownMenuItem>
          <DropdownMenuItem asChild><Link to={duplicatePath(row.kind, listPath, id)} state={from}>{t("discounts.duplicate")}</Link></DropdownMenuItem>
          {!ended && <DropdownMenuItem disabled={switching.busy} onSelect={() => switching.request({ kind: row.kind, id, on, name })}>{t(on ? "discounts.turnOn" : "discounts.turnOff")}</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>;
    } },
  ];

  return <DataTable data={list.rows} columns={columns} caption={t("discounts.title")} getRowId={(row) => discountOf(row).id} />;
}
