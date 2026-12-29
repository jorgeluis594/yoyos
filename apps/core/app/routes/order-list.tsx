import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { requestJson } from "@core/app/lib/request";
import type { TFunction } from "i18next";
import { companyPath } from "@core/app/locale";
import { formatCurrency } from "@core/app/format-currency";
import { useState, type ReactNode } from "react";
import { isRouteErrorResponse, Link, useLoaderData, useNavigate, type LoaderFunctionArgs } from "react-router";
import { Check, SlidersHorizontal, TriangleAlert, X } from "lucide-react";
import { orderBuyerLabel } from "@shared/order-buyer-label";
import { spacedPhone } from "@core/src/shared/presentation/spaced-phone";
import { orderListCountSchema, orderListLoaderSchema, type OrderListFilters } from "@shared/contracts/orders";
import { salesCalendarDay } from "@shared/orders-date";
import { DeliveryState, listDateTime, listDay, PaymentState } from "@core/app/components/order-list-cells";
import { privateUserContext } from "@core/app/private-user-context";
import { orders } from "@core/src/features/orders/composition";
import { productCategories } from "@core/src/features/products/product-categories";
import { toOrderAggregateListJson, toOrderListDispatchFields } from "@core/src/features/orders/presentation/order-json";
import { appliedGroups, emptyDrawerFilters, orderListCriteria, orderListQuery, parseOrderListQuery, withoutGroup, type DrawerGroup } from "@core/src/features/orders/presentation/order-list-filters";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { ErrorState } from "@core/app/components/ui/error-state";
import { DataTable, type TableColumn } from "@core/app/components/ui/data-table";
import { FilterBar } from "@core/app/components/ui/filter-bar";
import { PageHeader } from "@core/app/components/ui/page-header";
import { TextLink } from "@core/app/components/ui/text-link";
import { Pagination, PaginationContent, PaginationItem, PaginationNext, PaginationPrevious } from "@core/app/components/ui/pagination";
import { Empty, EmptyDescription, EmptyContent } from "@core/app/components/ui/empty";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { Sheet, SheetContent, SheetTrigger } from "@core/app/components/ui/sheet";
import { Checkbox } from "@core/app/components/ui/checkbox";
import { courierUploadFiles } from "@core/src/features/courier-upload-files/composition";
import { CourierUploadButton } from "@core/src/features/courier-upload-files/presentation/courier-upload-button";
import { DispatchLabelPrintDialog } from "@core/src/features/dispatch-labels/presentation/dispatch-label-print-dialog";
import { OrderLabelSelectionBar } from "@core/src/features/orders/presentation/order-label-selection-bar";
import { pageSelectionState, selectionScope, skipReason, summarizeSelection, type SelectedOrder } from "@core/src/features/orders/presentation/order-label-selection";
import { useOrderLabelSelection } from "@core/src/features/orders/presentation/use-order-label-selection";
import { requirePagePermission } from "@core/app/page-access";
import { branchesFeature, inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";
import { branches as branchPlaces } from "@core/src/features/branches/composition";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";

export async function loader({ request, context }: LoaderFunctionArgs) {
  requirePagePermission(context, "orders.view");
  const url = new URL(request.url);
  const parsed = parseOrderListQuery(url.searchParams);
  if (!parsed.success) throw new Response("INVALID_FILTERS", { status: 400 });
  const { company, user, permissions, features } = context.get(privateUserContext);
  const access = { companyId: company.id, userId: user.id };
  // With the feature off there is no branch to filter by, whatever the address says.
  const withBranches = features.includes(branchesFeature);
  const workplaces = withBranches ? await branchPlaces.loadWorkplaces({ ...access, permissions, features }) : null;
  if (workplaces && !workplaces.success) throw new Response(workplaces.error.message, { status: 503 });
  const filters = withBranches ? parsed.data : { ...parsed.data, branch: undefined };
  const today = salesCalendarDay(new Date());
  const criteria = orderListCriteria(filters, today);
  /** A toggle's counter is what the list would hold with it on; with it on, that is the list's own total. */
  const countWith = (toggle: "unpaid" | "undelivered") => filters[toggle] ? null : orders.countAggregates({ ...criteria, page: 1, [toggle]: true }, access);
  const [result, unpaid, undelivered, categories] = await Promise.all([orders.listAggregates(criteria, access), countWith("unpaid"), countWith("undelivered"), productCategories.list()]);
  if (!result.success) throw new Response(result.error.message, { status: result.error.code === "INVALID_ORDER" ? 400 : 503 });
  for (const count of [unpaid, undelivered]) if (count && !count.success) throw new Response(count.error.message, { status: count.error.code === "INVALID_ORDER" ? 400 : 503 });
  if (!categories.success) throw new Response("CATEGORIES_UNAVAILABLE", { status: 503 });
  const list = toOrderAggregateListJson(result.data);
  const items = list.items.map((item, index) => ({ ...item,
    itemCount: result.data.items[index].items.reduce((sum, product) => sum + product.quantity, 0),
    ...toOrderListDispatchFields(result.data.items[index]),
  }));
  const total = (count: typeof unpaid) => count === null ? result.data.total : count.success ? count.data : 0;
  return { ...orderListLoaderSchema.parse({ list: { ...list, items }, filters, base: companyPath(url.pathname, company.country, "/orders"),
    counts: { unpaid: total(unpaid), undelivered: total(undelivered) },
    categories: categories.data.map(({ id, name }) => ({ id, name })), today,
    branches: workplaces?.success ? workplaces.data.branches.map(({ id, name }) => ({ id, name })) : [],
    courierUploadFormats: courierUploadFiles.formats(company.country) }), canChangeSender: permissions.includes("settings.manage"),
    offersInStoreOrigin: features.includes(inStoreSalesFeature) };
}

type LoaderData = Awaited<ReturnType<typeof loader>>;
type Sale = LoaderData["list"]["items"][number];

function customerName(sale: Sale) {
  const label = orderBuyerLabel(sale.buyer, sale.buyerContact);
  if (label.kind === "name") return label.name;
  if (label.kind === "phone") return spacedPhone(label.phone);
  return label.kind === "username" ? `@${label.username}` : null;
}

function OrderLink({ sale, base }: { sale: Sale; base: string }) {
  const { t } = useTranslation();
  return <TextLink asChild><Link to={`${base}/${sale.id}`} aria-label={t("orders.orderNumber", { number: sale.number })} className="inline-flex items-center max-md:min-h-touch">#{sale.number}</Link></TextLink>;
}

export default function OrderList() {
  const { t, i18n } = useTranslation();
  const { list, filters, base, counts, categories, branches, today, courierUploadFormats, canChangeSender, offersInStoreOrigin } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const labels = useOrderLabelSelection(selectionScope(base, filters));
  const [printIds, setPrintIds] = useState<readonly string[]>([]);
  const [printOpen, setPrintOpen] = useState(false);
  const pageOrders: SelectedOrder[] = list.items;
  const summary = summarizeSelection(labels.selection);
  const pageState = pageSelectionState(labels.selection, pageOrders);
  const listUrl = (next: OrderListFilters) => {
    const query = orderListQuery(next).toString();
    return query ? `${base}?${query}` : base;
  };
  const muted = (sale: Sale) => sale.status === "cancelled" ? "text-muted-foreground" : "";
  const pageCheckbox = (label: string) => <Checkbox aria-label={label} disabled={pageOrders.length === 0} checked={pageState === "all" ? true : pageState === "some" ? "indeterminate" : false} onCheckedChange={() => labels.togglePage(pageOrders)} />;
  const columns: TableColumn<Sale>[] = [
    { id: "select", className: "w-10", header: pageCheckbox(t("dispatchLabels.selectPage")),
      cell: (sale) => <Checkbox aria-label={t("dispatchLabels.selectOrder", { number: sale.number })} checked={!!labels.selection[sale.id]} onCheckedChange={() => labels.toggle(sale)} /> },
    { id: "number", header: t("orderList.columns.order"), cell: (sale) => <div className="flex flex-col items-start gap-0.5">
      <OrderLink sale={sale} base={base} />
      <time dateTime={sale.createdAt} className="text-xs text-muted-foreground">{listDateTime(sale.createdAt, i18n.language, today)}</time>
      <SkipWarning item={sale} selected={!!labels.selection[sale.id]} />
    </div> },
    { id: "customer", header: t("orderList.columns.customer"), cell: (sale) => customerName(sale)
      ? <span className={`font-medium ${muted(sale)}`}>{customerName(sale)}</span> : <span className="text-muted-foreground">{t("orderList.noCustomer")}</span> },
    { id: "payment", header: t("orderList.columns.payment"), cell: (sale) => <PaymentState sale={sale} /> },
    { id: "delivery", header: t("orderList.columns.delivery"), cell: (sale) => <DeliveryState sale={sale} /> },
    { id: "total", header: t("orderList.columns.total"), align: "right",
      cell: (sale) => <span className={sale.status === "cancelled" ? "tabular-nums text-muted-foreground" : "font-semibold tabular-nums"}>{formatCurrency(sale.total.amount, sale.total.currency, i18n.language)}</span> },
  ];
  const filtered = !!filters.search || filters.unpaid || filters.undelivered || appliedGroups(filters).length > 0;
  const clearedAll: OrderListFilters = { ...filters, ...emptyDrawerFilters, search: undefined, unpaid: false, undelivered: false, page: 1 };
  const empty = <Empty><EmptyDescription>{t(filtered ? "orderList.emptyFiltered" : "orders.listEmpty")}</EmptyDescription>
    {filtered && <EmptyContent><Button asChild variant="link"><Link to={listUrl(clearedAll)}>{t("orderList.showAll")}</Link></Button></EmptyContent>}</Empty>;
  return <section>
    <PageHeader>
      <PageHeader.Heading>
        <PageHeader.Title>{t("orders.title")}<PageHeader.Count>{list.total}</PageHeader.Count></PageHeader.Title>
      </PageHeader.Heading>
      <PageHeader.Actions><Button asChild><Link to={`${base}/new`}>{t("orders.new")}</Link></Button></PageHeader.Actions>
    </PageHeader>
    <FilterBar key={filters.search ?? ""} searchName="search" searchValue={filters.search ?? ""} searchLabel={t("orderList.search")} submitLabel={t("orderList.searchSubmit")}
      placeholder={{ full: t("orderList.search"), short: t("orderList.searchShort") }} wrapAction
      hiddenFields={[...orderListQuery({ ...filters, search: undefined, page: 1 })].map(([name, value]) => ({ name, value }))}
      action={<div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label={t("orderList.quickFilters")} className="inline-flex gap-1 rounded-[var(--radius-control)] bg-muted p-1">
          {(["unpaid", "undelivered"] as const).map((toggle) => <QuickToggle key={toggle} pressed={filters[toggle]} count={counts[toggle]} label={t(`orderList.${toggle}`)}
            onPressedChange={() => navigate(listUrl({ ...filters, [toggle]: !filters[toggle], page: 1 }))} />)}
        </div>
        <OrderFilterSheet key={JSON.stringify(filters)} filters={filters} base={base} categories={categories} branches={branches} offersInStoreOrigin={offersInStoreOrigin} onApply={(next) => navigate(listUrl(next))} />
      </div>} />
    <AppliedFilters filters={filters} categories={categories} branches={branches} today={today} listUrl={listUrl} />
    <div className="order-list-section mt-6">
      <label className="order-list-select-page flex min-h-touch items-center gap-3 px-1 text-sm font-medium">
        {pageCheckbox(t("dispatchLabels.selectPageShort"))}
        <span aria-hidden="true">{t("dispatchLabels.selectPageShort")}</span>
      </label>
      <div className="order-list-table-wrap">
        <DataTable className="order-list-table" columns={columns} caption={t("orders.allOrders")} data={list.items} getRowId={(sale) => sale.id}
          getRowClassName={(sale) => labels.selection[sale.id] ? "bg-muted/40" : ""} emptyMessage={empty} />
      </div>
      <ul className="order-list-blocks rounded-[var(--radius-card)] border bg-card" aria-label={t("orders.allOrders")}>
        {list.items.length === 0 && <li className="p-4 text-center text-muted-foreground">{empty}</li>}
        {list.items.map((sale) => <li key={sale.id} className={`flex gap-3 border-b p-4 last:border-b-0 ${labels.selection[sale.id] ? "bg-muted/40" : ""}`}>
          <Checkbox className="mt-1.5" aria-label={t("dispatchLabels.selectOrder", { number: sale.number })} checked={!!labels.selection[sale.id]} onCheckedChange={() => labels.toggle(sale)} />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex items-start justify-between gap-3">
              <span className="flex min-w-0 flex-wrap items-center gap-x-2">
                <OrderLink sale={sale} base={base} />
                {customerName(sale) && <span className={`font-medium break-words ${muted(sale)}`}>{customerName(sale)}</span>}
              </span>
              <span className={`pt-2.5 ${sale.status === "cancelled" ? "tabular-nums text-muted-foreground" : "font-semibold tabular-nums"}`}>{formatCurrency(sale.total.amount, sale.total.currency, i18n.language)}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2"><PaymentState sale={sale} /><DeliveryState sale={sale} /></div>
            <time dateTime={sale.createdAt} className="text-sm text-muted-foreground">{listDateTime(sale.createdAt, i18n.language, today)}</time>
            <SkipWarning item={sale} selected={!!labels.selection[sale.id]} />
          </div>
        </li>)}
      </ul>
    </div>
    <Pagination aria-label={t("orders.pages")} className="mt-6 items-center justify-end gap-2"><span className="mr-auto text-sm text-muted-foreground">{t("orders.page", { page: list.page })}</span>
      <PaginationContent>
        {list.page > 1 && <PaginationItem><PaginationPrevious asChild><Link to={listUrl({ ...filters, page: list.page - 1 })}>{t("orders.previous")}</Link></PaginationPrevious></PaginationItem>}
        {list.page * list.pageSize < list.total && <PaginationItem><PaginationNext asChild><Link to={listUrl({ ...filters, page: list.page + 1 })}>{t("orders.next")}</Link></PaginationNext></PaginationItem>}
      </PaginationContent>
    </Pagination>
    {summary.total > 0 && <OrderLabelSelectionBar summary={summary} onClear={labels.clear} onPrint={() => { setPrintIds(summary.printableIds); setPrintOpen(true); }}
      extraAction={courierUploadFormats.length > 0 ? <CourierUploadButton orderIds={summary.ids} formats={courierUploadFormats} /> : undefined} />}
    <DispatchLabelPrintDialog open={printOpen} onOpenChange={setPrintOpen} orderIds={printIds} canChangeSender={canChangeSender} />
  </section>;
}

function QuickToggle({ pressed, count, label, onPressedChange }: { pressed: boolean; count: number; label: string; onPressedChange: () => void }) {
  return <button type="button" aria-pressed={pressed} onClick={onPressedChange}
    className={`inline-flex min-h-8 items-center gap-2 rounded-[calc(var(--radius-control)-2px)] border px-2.5 text-sm font-medium whitespace-nowrap max-md:min-h-touch ${pressed ? "border-border bg-card text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
    {pressed && <Check className="size-3.5" aria-hidden="true" />}{label}<span className="sr-only">, </span>
    <span className={`inline-flex h-5 min-w-5 items-center justify-center rounded-[var(--radius-badge)] px-1.5 text-xs font-semibold tabular-nums ${pressed ? "bg-primary text-primary-foreground" : "bg-foreground/10 text-foreground"}`}>{count}</span>
  </button>;
}

type Category = LoaderData["categories"][number];
type Branch = LoaderData["branches"][number];

const optionKeys = {
  payment: { none: "orderList.payment.none", partial: "orderList.payment.partial", paid: "orderList.payment.paid", to_review: "orderList.payment.to_review" },
  delivery: { pending: "orderList.delivery.pending", shipped: "orderList.delivery.shipped", delivered: "orderList.delivery.delivered" },
  dispatch: { overdue: "orderList.dispatch.overdue", today: "orderList.dispatch.today" },
  method: { home: "orderList.method.home", agency: "orderList.method.agency", store: "orderList.method.store" },
  source: { manual: "orderList.source.manual", whatsapp: "orderList.source.whatsapp", catalog: "orderList.source.catalog", in_store: "orderList.source.in_store" },
} as const;
type OptionGroup = keyof typeof optionKeys;
type OptionKey = { [G in OptionGroup]: (typeof optionKeys)[G][keyof (typeof optionKeys)[G]] }[OptionGroup];
const optionLabel = (t: TFunction, group: OptionGroup, value: string) => t((optionKeys[group] as Readonly<Record<string, OptionKey>>)[value]);

/** The applied label of one drawer filter. */
export function groupLabel(t: TFunction, group: DrawerGroup, filters: OrderListFilters, categories: readonly Category[], language: string, today: string, branches: readonly Branch[] = []): string {
  const day = (value: string) => listDay(new Date(`${value}T12:00:00.000Z`), language, today);
  switch (group) {
    case "date":
      if (filters.date !== "range") return t(`orderList.date.${filters.date ?? "today"}`);
      if (filters.from && filters.to) return t("orderList.date.between", { from: day(filters.from), to: day(filters.to) });
      return filters.from ? t("orderList.date.since", { from: day(filters.from) }) : t("orderList.date.until", { to: day(filters.to!) });
    case "category": return categories.find((category) => category.id === filters.category)?.name ?? t("orderList.group.category");
    case "customer": return t("orderList.noCustomer");
    case "branch": return (filters.branch ?? []).map((id) => branches.find((branch) => branch.id === id)?.name ?? t("orderList.group.branch")).join(", ");
    default: return (filters[group] ?? []).map((value) => optionLabel(t, group, value)).join(", ");
  }
}

function AppliedFilters({ filters, categories, branches, today, listUrl }: { filters: OrderListFilters; categories: readonly Category[]; branches: readonly Branch[]; today: string; listUrl: (next: OrderListFilters) => string }) {
  const { t, i18n } = useTranslation();
  const groups = appliedGroups(filters);
  if (groups.length === 0) return null;
  return <div className="mt-3 flex flex-wrap items-center gap-2">
    <span className="text-sm text-muted-foreground">{t("orderList.filteringBy")}</span>
    {groups.map((group) => {
      const label = groupLabel(t, group, filters, categories, i18n.language, today, branches);
      return <span key={group} className="inline-flex items-center gap-1 rounded-[var(--radius-control)] border bg-card py-0.5 pr-0.5 pl-2.5 text-sm">
        {label}
        <Link to={listUrl(withoutGroup(filters, group))} aria-label={t("orderList.remove", { label })}
          className="inline-flex size-7 items-center justify-center rounded-[var(--radius-badge)] text-muted-foreground hover:bg-muted hover:text-foreground max-md:size-touch"><X className="size-3.5" aria-hidden="true" /></Link>
      </span>;
    })}
    <Button asChild variant="link" className="px-1"><Link to={listUrl({ ...filters, ...emptyDrawerFilters, page: 1 })}>{t("orderList.clearFilters")}</Link></Button>
  </div>;
}

type Draft = Pick<OrderListFilters, "date" | "from" | "to" | "payment" | "delivery" | "dispatch" | "method" | "source" | "category" | "branch" | "customer">;
const draftOf = (filters: OrderListFilters): Draft => ({ date: filters.date, from: filters.from, to: filters.to, payment: filters.payment, delivery: filters.delivery,
  dispatch: filters.dispatch, method: filters.method, source: filters.source, category: filters.category, branch: filters.branch, customer: filters.customer });

function OptionButton({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" aria-pressed={pressed} onClick={onClick}
    className={`inline-flex min-h-9 items-center gap-1.5 rounded-[var(--radius-control)] border px-3 text-sm max-md:min-h-touch ${pressed ? "border-primary bg-accent font-medium" : "bg-card hover:bg-muted"}`}>
    {pressed && <Check className="size-3.5" aria-hidden="true" />}{children}
  </button>;
}

const toggled = <T extends string>(values: readonly T[] | undefined, value: T): T[] | undefined => {
  const next = values?.includes(value) ? values.filter((item) => item !== value) : [...(values ?? []), value];
  return next.length ? next : undefined;
};

function OrderFilterSheet({ filters, base, categories, branches, offersInStoreOrigin, onApply }: { filters: OrderListFilters; base: string; categories: readonly Category[]; branches: readonly Branch[]; offersInStoreOrigin: boolean; onApply: (next: OrderListFilters) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => draftOf(filters));
  const next: OrderListFilters = { ...filters, ...draft, page: 1 };
  const query = orderListQuery(next).toString();
  const counter = useQuery({
    queryKey: ["orders", "count", query],
    enabled: open,
    queryFn: ({ signal }) => requestJson(`${base}/count${query ? `?${query}` : ""}`, orderListCountSchema, { signal }),
  });
  const count = counter.isFetching || counter.isError ? undefined : counter.data;
  const applied = appliedGroups(filters).length;
  const set = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));
  const group = (name: DrawerGroup, children: ReactNode) => <div role="group" aria-labelledby={`order-filter-${name}`} className="flex flex-col gap-2.5 border-b pb-5 last:border-b-0">
    <p id={`order-filter-${name}`} className="text-sm font-medium">{t(`orderList.group.${name}`)}</p><div className="flex flex-wrap gap-2">{children}</div></div>;
  const multi = <K extends "payment" | "delivery" | "dispatch" | "method" | "source">(key: K, values: readonly NonNullable<Draft[K]>[number][]) => group(key, values.map((value) =>
    <OptionButton key={value} pressed={!!(draft[key] as readonly string[] | undefined)?.includes(value)} onClick={() => set({ [key]: toggled(draft[key] as readonly string[] | undefined, value) } as Partial<Draft>)}>{optionLabel(t, key, value)}</OptionButton>));
  const categoryItems = [{ value: "all", label: t("orderList.allCategories") }, ...categories.map((category) => ({ value: category.id, label: category.name }))];
  const customerItems = [{ value: "all", label: t("orderList.allCustomers") }, { value: "general_public", label: t("orderList.noCustomer") }];
  return <Sheet open={open} onOpenChange={(value) => { setOpen(value); if (!value) setDraft(draftOf(filters)); }}>
    <SheetTrigger asChild><Button variant="outline" className="min-h-control max-md:min-h-touch" aria-label={applied ? t("orderList.filtersApplied", { count: applied }) : t("orderList.filters")}>
      <SlidersHorizontal data-icon="inline-start" aria-hidden="true" />{t("orderList.filters")}
      {applied > 0 && <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-[var(--radius-badge)] bg-primary px-1.5 text-xs font-semibold text-primary-foreground tabular-nums">{applied}</span>}
    </Button></SheetTrigger>
    <SheetContent title={t("orderList.drawerTitle")} description={t("orderList.drawerDescription")}>
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); setOpen(false); onApply(next); }}>
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
          {group("date", <>
            {(["today", "yesterday", "last7", "last30", "month", "range"] as const).map((preset) =>
              <OptionButton key={preset} pressed={draft.date === preset} onClick={() => set(draft.date === preset ? { date: undefined, from: undefined, to: undefined } : { date: preset, from: undefined, to: undefined })}>{t(`orderList.date.${preset}`)}</OptionButton>)}
            {draft.date === "range" && <div className="grid w-full grid-cols-2 gap-3">
              <Field><FieldLabel htmlFor="order-filter-from">{t("orderList.date.from")}</FieldLabel><Input id="order-filter-from" type="date" value={draft.from ?? ""} max={draft.to} onChange={(event) => set({ from: event.target.value || undefined })} /></Field>
              <Field><FieldLabel htmlFor="order-filter-to">{t("orderList.date.to")}</FieldLabel><Input id="order-filter-to" type="date" value={draft.to ?? ""} min={draft.from} onChange={(event) => set({ to: event.target.value || undefined })} /></Field>
            </div>}
          </>)}
          {branches.length > 0 && group("branch", branches.map((branch) =>
            <OptionButton key={branch.id} pressed={!!draft.branch?.includes(branch.id)} onClick={() => set({ branch: toggled(draft.branch, branch.id) })}>{branch.name}</OptionButton>))}
          {multi("payment", ["none", "partial", "paid", "to_review"])}
          {multi("delivery", ["pending", "shipped", "delivered"])}
          {multi("dispatch", ["overdue", "today"])}
          {multi("method", ["home", "agency", "store"])}
          {multi("source", offersInStoreOrigin ? ["manual", "whatsapp", "catalog", "in_store"] : ["manual", "whatsapp", "catalog"])}
          <Field className="border-b pb-5"><FieldLabel htmlFor="order-filter-category">{t("orderList.group.category")}</FieldLabel>
            <Select items={categoryItems} value={draft.category ?? "all"} onValueChange={(value) => set({ category: value === "all" ? undefined : String(value) })}>
              <SelectTrigger id="order-filter-category"><SelectValue /></SelectTrigger>
              <SelectContent>{categoryItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
            </Select></Field>
          <Field><FieldLabel htmlFor="order-filter-customer">{t("orderList.group.customer")}</FieldLabel>
            <Select items={customerItems} value={draft.customer} onValueChange={(value) => set({ customer: value === "general_public" ? "general_public" : "all" })}>
              <SelectTrigger id="order-filter-customer"><SelectValue /></SelectTrigger>
              <SelectContent>{customerItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
            </Select></Field>
        </div>
        <div className="flex gap-2 border-t p-5">
          <Button type="button" variant="outline" className="flex-1" onClick={() => setDraft({ ...emptyDrawerFilters })}>{t("orderList.clear")}</Button>
          <Button type="submit" className="flex-1">{count ? t("orderList.show", { count: count.total }) : t("orderList.showUnknown")}</Button>
        </div>
      </form>
    </SheetContent>
  </Sheet>;
}

function SkipWarning({ item, selected }: { item: SelectedOrder; selected: boolean }) {
  const { t } = useTranslation();
  const reason = selected ? skipReason(item) : null;
  return reason && <span className="flex items-center gap-1 text-xs font-normal text-[var(--warning)]"><TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />{t(`dispatchLabels.rowSkip.${reason}`)}</span>;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const refusal = sectionRefusalOf(error);
  if (refusal) return <SectionRefused reason={refusal} />;
  const invalid = isRouteErrorResponse(error) && error.status === 400;
  return <ErrorState title={invalid ? t("orders.invalidFilters") : t("orders.listError")} description={invalid ? t("orders.invalidFiltersHint") : t("common.retry")} action={<Button asChild variant="outline"><a href="?">{t("orders.backSales")}</a></Button>} />;
}
