import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useNavigation } from "react-router";
import { stockMovementKinds, type StockMovementListResponse } from "@shared/contracts/stock";
import { Button } from "@core/app/components/ui/button";
import { DataTable, DataTableSkeleton, type TableColumn } from "@core/app/components/ui/data-table";
import { Field, FieldLabel } from "@core/app/components/ui/field";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Pagination, PaginationContent, PaginationItem, PaginationLink } from "@core/app/components/ui/pagination";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { SuccessToast } from "@core/app/components/ui/toast";
import { TextLink } from "@core/app/components/ui/text-link";
import { variantTitle } from "@core/src/features/products/presentation/stock-adjustment-model";
import type { StockToastState } from "@core/src/features/products/presentation/stock-adjustment-form";
import { kindFilterOptions, movementDate, movementKindText, signedQuantity } from "@core/src/features/products/presentation/stock-texts";
import type { WarehouseOption } from "@core/src/features/products/presentation/warehouse-select";
import { StockVariantCombobox } from "@core/src/features/products/presentation/stock-variant-combobox";

type Item = StockMovementListResponse["items"][number];

export type HistoryFilters = Readonly<{ variantId: string | null; kind: string | null; page: number; warehouseId?: string | null }>;

/** The history's address for a filter and page; only what is set travels, so the clean history has no query. */
export function historyUrl(base: string, { variantId, kind, page, warehouseId }: HistoryFilters): string {
  const query = new URLSearchParams({ ...(warehouseId ? { warehouseId } : {}), ...(variantId ? { variantId } : {}), ...(kind ? { kind } : {}), ...(page > 1 ? { page: String(page) } : {}) });
  return query.size > 0 ? `${base}?${query}` : base;
}

/** The address of the form, with the filtered variant already added. */
export function newAdjustmentUrl(base: string, variantId: string | null, warehouseId?: string | null): string {
  const query = new URLSearchParams({ ...(variantId ? { variantId } : {}), ...(warehouseId ? { warehouseId } : {}) });
  return `${base}/new${query.size > 0 ? `?${query}` : ""}`;
}

/** `/es-PE/products/stock-movements` → `/es-PE/orders`. */
export const ordersPath = (base: string): string => base.replace(/\/products\/stock-movements$/, "/orders");

export function isKnownKind(value: string | null): value is (typeof stockMovementKinds)[number] {
  return value !== null && (stockMovementKinds as readonly string[]).includes(value);
}

type Props = Readonly<{
  list: StockMovementListResponse;
  base: string;
  filters: HistoryFilters;
  /** False for a person who cannot adjust the stock: no «Nuevo ajuste». */
  canAdjust?: boolean;
  /** The warehouses of the person, for the filter and the column; `null` with the feature off, when none is named. */
  warehouses?: readonly WarehouseOption[] | null;
  /** Without them the order of a movement is text, not a link. */
  canViewOrders?: boolean;
}>;

/** «Movimientos de stock»: filters in the address, one row per movement and variant, numbered pages. */
export function StockMovementsTable({ list, base, filters, canAdjust = true, warehouses = null, canViewOrders = true }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const loading = useNavigation().state === "loading";
  const passed = (location.state as Partial<StockToastState> | null)?.stockToast;
  const [toast] = useState(passed ?? null);
  const [toastOpen, setToastOpen] = useState(passed !== undefined);
  // The toast belongs to this arrival: reloading or coming back to the page does not show it again.
  useEffect(() => {
    if (passed === undefined) return;
    try { window.history.replaceState({ ...window.history.state, usr: null }, ""); } catch { /* the toast was shown; nothing else depends on the state */ }
  }, [passed]);

  const warehouseId = filters.warehouseId ?? null;
  const filtered = filters.variantId !== null || filters.kind !== null || warehouseId !== null;
  const warehouseItems = warehouses && [{ value: "all", label: t("warehouseStock.all") }, ...warehouses.map((warehouse) => ({ value: warehouse.id, label: warehouse.name }))];
  const go = (next: HistoryFilters) => void navigate(historyUrl(base, next));
  const kindItems = kindFilterOptions(t);
  const pages = Math.ceil(list.total / list.pageSize);
  const orders = ordersPath(base);

  const columns: TableColumn<Item>[] = [
    { id: "date", header: t("stock.columnDate"), mobile: "description", cell: (item) => <span className="whitespace-nowrap tabular-nums">{movementDate(item.createdAt)}</span> },
    { id: "product", header: t("stock.columnProduct"), mobile: "title", cell: (item) => {
      const marks = [item.variant.status !== "active" ? t("stock.inactive") : null, item.variant.productHidden ? t("stock.hidden") : null].filter(Boolean);
      const name = variantTitle({ productName: item.variant.productName, optionValues: item.variant.optionValues, hasOptions: item.variant.optionValues.length > 0 });
      return <span className="break-words">{name}{marks.length > 0 && <span className="ml-2 text-sm text-muted-foreground">{marks.join(", ")}</span>}</span>;
    } },
    { id: "kind", header: t("stock.columnKind"), mobile: "description", cell: (item) => movementKindText(t, item.kind, item.saleOrigin) },
    { id: "quantity", header: t("stock.columnQuantity"), mobile: "value", align: "right",
      cell: (item) => <span className={item.quantity > 0 ? "font-medium text-[var(--success)]" : "font-medium"}>{signedQuantity(item.quantity)}</span> },
    { id: "stock", header: t("stock.columnStock"), mobile: "description", align: "right", cell: (item) => item.resultingStock },
    ...(warehouses ? [{ id: "warehouse", header: t("warehouseStock.warehouse"), mobile: "description", cell: (item: Item) => item.warehouse?.name ?? "—" } as const] : []),
    { id: "note", header: t("stock.columnNote"), mobile: "description", className: "min-w-40 whitespace-normal break-words", cell: (item) => item.note ?? "—" },
    { id: "user", header: t("stock.columnUser"), mobile: "description", cell: (item) => item.actor.kind === "user" ? item.actor.name ?? "—" : item.actor.kind === "customer" ? t("stock.customer") : item.actor.kind === "deleted_account" ? t("deletedPerson.name") : "—" },
    { id: "reference", header: t("stock.columnReference"), mobile: "description", cell: (item) => item.order
      ? canViewOrders ? <TextLink asChild><Link to={`${orders}/${item.order.id}`}>{t("stock.orderLink", { number: item.order.number })}</Link></TextLink> : t("stock.orderLink", { number: item.order.number })
      : "" },
  ];

  const addAdjustment = canAdjust && <Button asChild><Link to={newAdjustmentUrl(base, filters.variantId, warehouseId)}>{t("stock.newAdjustment")}</Link></Button>;
  const clearFilters = <Button asChild variant="outline"><Link to={base}>{t("stock.clearFilters")}</Link></Button>;
  const emptyMessage = !filtered
    ? <div className="grid justify-items-center gap-3"><p>{t("stock.emptyAll")}</p>{addAdjustment}</div>
    : filters.variantId !== null && filters.kind === null && warehouseId === null
      ? <div className="grid justify-items-center gap-3"><p>{t("stock.emptyVariant")}</p>{addAdjustment}</div>
      : <div className="grid justify-items-center gap-3"><p>{t("stock.emptyFiltered")}</p>{clearFilters}</div>;

  return <section aria-busy={loading}>
    <nav aria-label={t("stock.historyTitle")} className="mb-2 text-sm text-muted-foreground">
      <TextLink asChild><Link to={base.replace(/\/stock-movements$/, "")}>{t("stock.breadcrumbProducts")}</Link></TextLink> › <span aria-current="page">{t("stock.historyTitle")}</span>
    </nav>
    <PageHeader>
      <PageHeader.Heading><PageHeader.Title>{t("stock.historyTitle")}<PageHeader.Count>{list.total}</PageHeader.Count></PageHeader.Title></PageHeader.Heading>
      <PageHeader.Actions>{addAdjustment}</PageHeader.Actions>
    </PageHeader>
    <div className="mt-6 flex flex-wrap items-end gap-4">
      <div className="w-full sm:w-80">
        <StockVariantCombobox id="stock-variant-filter" label={t("stock.variantFilter")} mode="filter" warehouseId={warehouseId}
          onPick={(entry) => go({ ...filters, variantId: entry.variant.id, page: 1 })} />
      </div>
      <Field className="sm:w-56">
        <FieldLabel htmlFor="stock-kind-filter">{t("stock.kindFilter")}</FieldLabel>
        <Select items={kindItems} value={filters.kind ?? "all"} onValueChange={(value) => go({ ...filters, kind: typeof value === "string" && value !== "all" ? value : null, page: 1 })}>
          <SelectTrigger id="stock-kind-filter"><SelectValue /></SelectTrigger>
          <SelectContent>{kindItems.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      {warehouseItems && warehouses.length > 0 && <Field className="sm:w-56">
        <FieldLabel htmlFor="stock-warehouse-filter">{t("warehouseStock.warehouse")}</FieldLabel>
        <Select items={warehouseItems} value={warehouseId ?? "all"} onValueChange={(value) => go({ ...filters, warehouseId: typeof value === "string" && value !== "all" ? value : null, page: 1 })}>
          <SelectTrigger id="stock-warehouse-filter"><SelectValue /></SelectTrigger>
          <SelectContent>{warehouseItems.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
        </Select>
      </Field>}
      {filtered && clearFilters}
    </div>
    {filters.variantId !== null && list.variant && <p className="mt-3 flex flex-wrap items-center gap-2 text-sm" data-testid="variant-filter">
      <span className="text-muted-foreground">{t("stock.variantFilter")}:</span>
      <span className="font-medium">{variantTitle({ productName: list.variant.productName, optionValues: list.variant.optionValues, hasOptions: list.variant.optionValues.length > 0 })}</span>
      {list.variant.status !== "active" && <span className="text-muted-foreground">{t("stock.inactive")}</span>}
      <Button type="button" variant="link" size="inline" aria-label={t("stock.clearVariant")} onClick={() => go({ ...filters, variantId: null, page: 1 })}>{t("stock.clearFilters")}</Button>
    </p>}
    {loading
      ? <DataTableSkeleton className="mt-6" columns={columns} caption={t("stock.caption")} />
      : <DataTable className="mt-6" columns={columns} caption={t("stock.caption")} getRowId={(item) => item.id} data={list.items} emptyMessage={emptyMessage} />}
    {pages > 1 && <Pagination aria-label={t("stock.pages")} className="mt-6">
      <PaginationContent>
        {Array.from({ length: pages }, (_, index) => index + 1).map((page) => <PaginationItem key={page}>
          <PaginationLink asChild isActive={page === list.page}><Link to={historyUrl(base, { ...filters, page })} aria-label={t("stock.page", { page })}>{page}</Link></PaginationLink>
        </PaginationItem>)}
      </PaginationContent>
    </Pagination>}
    {toast && <SuccessToast open={toastOpen} onOpenChange={setToastOpen}>
      {toast.kind === "saved" ? t("stock.saved", { count: toast.count }) : t("stock.alreadyRecorded")}
    </SuccessToast>}
  </section>;
}
