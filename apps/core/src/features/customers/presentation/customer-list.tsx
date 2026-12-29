import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Link, useLocation, useNavigate, useNavigation, useRevalidator, useSearchParams } from "react-router";
import type { z } from "zod";
import { customerListLoaderSchema, type CustomerListJson } from "@shared/contracts/customers";
import { salesTimeZone } from "@shared/orders-date";
import { Button } from "@core/app/components/ui/button";
import { DataTable, type TableColumn } from "@core/app/components/ui/data-table";
import { Empty, EmptyContent, EmptyDescription } from "@core/app/components/ui/empty";
import { ErrorState } from "@core/app/components/ui/error-state";
import { FilterBar } from "@core/app/components/ui/filter-bar";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Pagination, PaginationContent, PaginationItem, PaginationNext, PaginationPrevious } from "@core/app/components/ui/pagination";
import { TextLink } from "@core/app/components/ui/text-link";
import { customerListSearchMaxLength, customerListSearchMinLength } from "@core/src/features/customers/domain/customer-list-search";
import { spacedPhone } from "@core/src/shared/presentation/spaced-phone";

type LoaderData = z.output<typeof customerListLoaderSchema>;
type Row = CustomerListJson["items"][number];

/** The pause after the last keystroke before the search reaches the address. */
export const customerSearchDebounceMs = 250;

const locale = (language: string) => language === "pt" ? "pt-BR" : "es-PE";

/** «11 dic · 3:05 p. m.» in sales time, with the year only when it is not the current one. Same text as «Ventas». */
export function lastOrderText(iso: string, language: string, today: string): string {
  const date = new Date(iso);
  const year = new Intl.DateTimeFormat("en-CA", { timeZone: salesTimeZone, year: "numeric" }).format(date);
  const day = date.toLocaleDateString(locale(language), { day: "numeric", month: "short", timeZone: salesTimeZone, ...(year === today.slice(0, 4) ? {} : { year: "numeric" }) })
    .replace(/\./g, "").replace(/ de /g, " ");
  return `${day} · ${date.toLocaleTimeString(locale(language), { hour: "numeric", minute: "2-digit", timeZone: salesTimeZone })}`;
}

const documentText = (t: TFunction, document: NonNullable<Row["document"]>) => `${t(`customersSection.list.documents.${document.type}`)} ${document.number}`;

/** The list address for a search and a page; no page means the first. */
export function customerListUrl(base: string, search: string, page = 1): string {
  const params = new URLSearchParams();
  if (search !== "") params.set("search", search);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}

export function CustomerList({ data }: Readonly<{ data: LoaderData }>) {
  const { t, i18n } = useTranslation();
  const { list, search, base, today } = data;
  const navigate = useNavigate();
  const location = useLocation();
  const navigation = useNavigation();
  const [text, setText] = useState(search);
  const sent = useRef(search);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // The address changed by itself (back, a shared link, **Ver todos los clientes**): the field follows it.
  useEffect(() => { if (search !== sent.current) { sent.current = search; setText(search); } }, [search]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const go = (value: string) => {
    clearTimeout(timer.current);
    const next = value.trim();
    if (next === sent.current) return;
    sent.current = next;
    void navigate(customerListUrl(base, next), { replace: true });
  };
  const change = (value: string) => {
    setText(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => go(value), customerSearchDebounceMs);
  };

  const from = `${location.pathname}${location.search}`;
  const ordersPath = base.replace(/\/customers$/, "/orders");
  const trimmed = text.trim();
  const tooShort = trimmed.length > 0 && trimmed.length < customerListSearchMinLength;
  const loading = navigation.state === "loading";
  const customerLink = (row: Row) => <TextLink asChild><Link to={`${base}/${row.id}`} state={{ from }} className="inline-flex items-center break-words max-md:min-h-touch">{row.name}</Link></TextLink>;
  const missing = (key: "noDocument" | "noPhone") => <span className="text-muted-foreground">{t(`customersSection.list.${key}`)}</span>;
  const lastOrder = (row: Row) => row.lastOrderAt
    ? <time dateTime={row.lastOrderAt}>{lastOrderText(row.lastOrderAt, i18n.language, today)}</time>
    : <span className="text-muted-foreground">{t("customersSection.list.noOrders")}</span>;
  const columns: TableColumn<Row>[] = [
    { id: "customer", header: t("customersSection.list.columns.customer"), cell: customerLink },
    { id: "document", header: t("customersSection.list.columns.document"), cell: (row) => row.document ? documentText(t, row.document) : missing("noDocument") },
    { id: "phone", header: t("customersSection.list.columns.phone"), cell: (row) => row.phone ? <span className="tabular-nums">{spacedPhone(row.phone)}</span> : missing("noPhone") },
    { id: "lastOrder", header: t("customersSection.list.columns.lastOrder"), cell: lastOrder },
  ];
  const identity = (row: Row) => [row.document ? documentText(t, row.document) : null, row.phone ? spacedPhone(row.phone) : null].filter((part) => part !== null).join(" · ");
  const empty = list.hasCustomers
    ? <Empty><EmptyDescription className="break-words">{t("customersSection.list.noMatches", { search: search.trim() })}</EmptyDescription>
      <EmptyContent><Button asChild variant="link"><Link to={base}>{t("customersSection.list.showAll")}</Link></Button></EmptyContent></Empty>
    : <Empty><EmptyDescription>{t("customersSection.list.empty")}</EmptyDescription>
      <EmptyContent><Button asChild variant="link"><Link to={ordersPath}>{t("customersSection.list.goSales")}</Link></Button></EmptyContent></Empty>;

  return <section>
    <PageHeader>
      <PageHeader.Heading><PageHeader.Title>{t("customersSection.list.title")}<PageHeader.Count>{list.total}</PageHeader.Count></PageHeader.Title></PageHeader.Heading>
    </PageHeader>
    <FilterBar searchName="search" searchValue={text} searchLabel={t("customersSection.list.search")} submitLabel={t("customersSection.list.searchSubmit")}
      placeholder={{ full: t("customersSection.list.search"), short: t("customersSection.list.searchShort") }}
      onSearchChange={change} onSearchSubmit={() => go(text)} searchMaxLength={customerListSearchMaxLength} searchHint={tooShort ? t("customersSection.list.tooShort") : undefined} />
    <div className="@container mt-6" aria-busy={loading} data-loading={loading || undefined}>
      <div className={`transition-opacity ${loading ? "opacity-60" : ""}`}>
        <div className="hidden @3xl:block">
          <DataTable columns={columns} caption={t("customersSection.list.caption")} data={list.items} getRowId={(row) => row.id} emptyMessage={empty} />
        </div>
        <ul className="rounded-[var(--radius-card)] border bg-card @3xl:hidden" aria-label={t("customersSection.list.caption")}>
          {list.items.length === 0 && <li className="p-4 text-center text-muted-foreground">{empty}</li>}
          {list.items.map((row) => <li key={row.id} className="flex flex-col gap-1 border-b p-4 last:border-b-0">
            <span className="font-medium">{customerLink(row)}</span>
            {identity(row) !== "" && <span className="text-sm text-muted-foreground tabular-nums">{identity(row)}</span>}
            <span className="text-sm text-muted-foreground">{lastOrder(row)}</span>
          </li>)}
        </ul>
      </div>
    </div>
    <Pagination aria-label={t("orders.pages")} className="mt-6 items-center justify-end gap-2"><span className="mr-auto text-sm text-muted-foreground">{t("orders.page", { page: list.page })}</span>
      <PaginationContent>
        {list.page > 1 && <PaginationItem><PaginationPrevious asChild><Link to={customerListUrl(base, search.trim(), list.page - 1)}>{t("orders.previous")}</Link></PaginationPrevious></PaginationItem>}
        {list.page * list.pageSize < list.total && <PaginationItem><PaginationNext asChild><Link to={customerListUrl(base, search.trim(), list.page + 1)}>{t("orders.next")}</Link></PaginationNext></PaginationItem>}
      </PaginationContent>
    </Pagination>
  </section>;
}

/** The load error keeps the title and the search the seller had typed (it lives in the address). */
export function CustomerListError({ invalid }: Readonly<{ invalid: boolean }>) {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const revalidator = useRevalidator();
  const location = useLocation();
  const base = location.pathname;
  return <section>
    <PageHeader><PageHeader.Heading><PageHeader.Title>{t("customersSection.list.title")}</PageHeader.Title></PageHeader.Heading></PageHeader>
    <FilterBar key={params.get("search") ?? ""} searchName="search" searchValue={params.get("search") ?? ""} searchLabel={t("customersSection.list.search")}
      submitLabel={t("customersSection.list.searchSubmit")} placeholder={{ full: t("customersSection.list.search"), short: t("customersSection.list.searchShort") }}
      searchMaxLength={customerListSearchMaxLength} />
    <ErrorState className="mt-6 mx-0" title={invalid ? t("customersSection.list.invalidAddress") : t("customersSection.list.loadError")}
      action={invalid ? <Button asChild variant="outline"><Link to={base}>{t("customersSection.list.showAll")}</Link></Button>
        : <Button variant="outline" disabled={revalidator.state === "loading"} onClick={() => void revalidator.revalidate()}>{t("customersSection.list.retry")}</Button>} />
  </section>;
}
