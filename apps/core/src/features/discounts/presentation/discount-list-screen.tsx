import { Suspense, useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Await, Link, useFetcher, useLocation, useRevalidator } from "react-router";
import type { DiscountState } from "@shared/discounts";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { DataTable, DataTableSkeleton, type TableColumn } from "@core/app/components/ui/data-table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@core/app/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription } from "@core/app/components/ui/empty";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Pagination, PaginationContent, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from "@core/app/components/ui/pagination";
import { SuccessToast } from "@core/app/components/ui/toast";
import type { DiscountPage, DiscountRow } from "@core/src/features/discounts/application/list-discounts";
import type { DiscountKind } from "@core/src/features/discounts/domain/discount";
import type { SellerCap } from "@core/src/features/discounts/domain/seller-cap";
import type { DiscountActionResult, ListActionBody } from "@core/src/features/discounts/presentation/discount-actions";
import { formatAmount, formatDay, valueText } from "@core/src/features/discounts/presentation/discount-format";
import { discountPath } from "@core/src/features/discounts/presentation/discount-paths";
import { SellerCapCard } from "@core/src/features/discounts/presentation/seller-cap-card";
import { useCheck } from "@core/src/features/discounts/presentation/use-check";
import type { DiscountNotice } from "@core/src/features/discounts/presentation/use-save-discount";

export type DiscountListData = Readonly<{
  /** Null when the list could not be read. */
  list: Promise<DiscountPage | null>;
  cap: SellerCap | null;
  listPath: string;
}>;

const stateBadge = { active: "success", scheduled: "info", off: "secondary", ended: "outline" } as const satisfies Record<DiscountState, string>;
const discountOf = (row: DiscountRow) => row.kind === "promotion" ? row.promotion : row.freeDelivery;

export function DiscountListScreen({ data }: Readonly<{ data: DiscountListData }>) {
  const { t } = useTranslation();
  const location = useLocation();
  const notice = (location.state as { notice?: DiscountNotice } | null)?.notice;
  const [noticeOpen, setNoticeOpen] = useState(Boolean(notice));

  return <div className="flex flex-col gap-6">
    <PageHeader>
      <PageHeader.Heading><PageHeader.Title>{t("discounts.title")}</PageHeader.Title></PageHeader.Heading>
      <PageHeader.Actions><NewDiscountMenu listPath={data.listPath} /></PageHeader.Actions>
    </PageHeader>
    <Suspense fallback={<ListSkeleton />}>
      <Await resolve={data.list}>{(list: DiscountPage | null) => <DiscountList list={list} listPath={data.listPath} />}</Await>
    </Suspense>
    <SellerCapCard cap={data.cap} listPath={data.listPath} />
    {notice && <SuccessToast open={noticeOpen} onOpenChange={setNoticeOpen}>{t(`discounts.toasts.${notice.kind}.${notice.done}`)}</SuccessToast>}
  </div>;
}

function NewDiscountMenu({ listPath }: Readonly<{ listPath: string }>) {
  const { t } = useTranslation();
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button type="button">{t("discounts.create")}</Button></DropdownMenuTrigger>
    <DropdownMenuContent>
      <DropdownMenuItem asChild><Link to={discountPath("promotion", listPath, "new")}>{t("discounts.newPromotion")}</Link></DropdownMenuItem>
      <DropdownMenuItem asChild><Link to={discountPath("free_delivery", listPath, "new")}>{t("discounts.newFreeDelivery")}</Link></DropdownMenuItem>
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

function DiscountList({ list, listPath }: Readonly<{ list: DiscountPage | null; listPath: string }>) {
  const { t, i18n } = useTranslation();
  const revalidator = useRevalidator();
  const switching = useSwitch(listPath);

  if (!list) return <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">{t("discounts.loadError")}
    <Button type="button" variant="outline" size="sm" disabled={revalidator.state !== "idle"} onClick={() => void revalidator.revalidate()}>{t("discounts.retry")}</Button></div>;
  if (list.total === 0) return <Empty>
    <EmptyDescription>{t("discounts.empty")}</EmptyDescription>
    <EmptyContent><NewDiscountMenu listPath={listPath} /></EmptyContent>
  </Empty>;

  const columns: readonly TableColumn<DiscountRow>[] = [
    { id: "name", header: t("discounts.columns.name"), mobile: "title", cell: (row) => <div>
      <p className="break-words font-medium">{discountOf(row).name}</p>
      {row.kind === "promotion" && row.unreachedProducts > 0 && <p className="text-sm text-[var(--warning)]">{t("discounts.unreached", { count: row.unreachedProducts })}</p>}
    </div> },
    { id: "kind", header: t("discounts.columns.kind"), mobile: "description", cell: (row) => t(`discounts.kinds.${row.kind}`) },
    { id: "value", header: t("discounts.columns.value"), mobile: "description", cell: (row) => row.kind === "promotion"
      ? valueText(row.promotion.value, i18n.language, t)
      : t("discounts.minimumValue", { amount: formatAmount({ amount: row.freeDelivery.minimum, currency: row.freeDelivery.currency }, i18n.language) }) },
    { id: "dates", header: t("discounts.columns.dates"), mobile: "description", cell: (row) => {
      const { startsOn, endsOn } = discountOf(row);
      const start = formatDay(startsOn, i18n.language);
      return endsOn === null ? t("discounts.openEnded", { start }) : t("discounts.dateRange", { start, end: formatDay(endsOn, i18n.language) });
    } },
    { id: "state", header: t("discounts.columns.state"), mobile: "value", cell: (row) => <Badge variant={stateBadge[row.state]}>{t(`discounts.states.${row.state}`)}</Badge> },
    { id: "actions", header: t("discounts.columns.actions"), mobile: "actions", align: "right", cell: (row) => {
      const { id, name } = discountOf(row);
      const href = discountPath(row.kind, listPath, id);
      const ended = row.state === "ended";
      const on = row.state === "off";
      return <div className="flex flex-wrap justify-end gap-2">
        <Button asChild variant="outline" size="sm"><Link to={href} aria-label={t(ended ? "discounts.viewLabel" : "discounts.editLabel", { name })}>{t(ended ? "discounts.view" : "discounts.edit")}</Link></Button>
        {!ended && <Button type="button" variant="outline" size="sm" disabled={switching.busy} aria-label={t(on ? "discounts.turnOnLabel" : "discounts.turnOffLabel", { name })}
          onClick={() => switching.request({ kind: row.kind, id, on, name })}>{t(on ? "discounts.turnOn" : "discounts.turnOff")}</Button>}
      </div>;
    } },
  ];
  const { asking, sent } = switching;

  return <div className="flex flex-col gap-4">
    <DataTable data={list.rows} columns={columns} caption={t("discounts.title")} getRowId={(row) => discountOf(row).id} />
    {list.pages > 1 && <Pagination aria-label={t("discounts.pages")}>
      <PaginationContent>
        {list.page > 1 && <PaginationItem><PaginationPrevious asChild><Link to={`${listPath}?page=${list.page - 1}`}>{t("discounts.previous")}</Link></PaginationPrevious></PaginationItem>}
        <PaginationItem><PaginationLink asChild isActive size="default"><Link to={`${listPath}?page=${list.page}`}>{t("discounts.pageOf", { page: list.page, pages: list.pages })}</Link></PaginationLink></PaginationItem>
        {list.page < list.pages && <PaginationItem><PaginationNext asChild><Link to={`${listPath}?page=${list.page + 1}`}>{t("discounts.next")}</Link></PaginationNext></PaginationItem>}
      </PaginationContent>
    </Pagination>}
    {switching.verifying && <p role="status" className="text-sm text-muted-foreground">{t("discounts.verifying")}</p>}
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
