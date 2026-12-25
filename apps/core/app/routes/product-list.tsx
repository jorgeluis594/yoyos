import { useTranslation } from "react-i18next";
import { companyPath } from "@core/app/locale";
import { formatCurrency } from "@core/app/format-currency";
import { log } from "@core/src/shared/infrastructure/logger";
import { useRef } from "react";
import { isRouteErrorResponse, Link, redirect, useLoaderData, useNavigation, useSubmit, type LoaderFunctionArgs } from "react-router";
import { EyeOff } from "lucide-react";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { DataTable, type TableColumn } from "@core/app/components/ui/data-table";
import { ErrorState } from "@core/app/components/ui/error-state";
import { FilterBar } from "@core/app/components/ui/filter-bar";
import { Pagination, PaginationContent, PaginationItem, PaginationLink } from "@core/app/components/ui/pagination";
import { PageHeader } from "@core/app/components/ui/page-header";
import { TextLink } from "@core/app/components/ui/text-link";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { Field, FieldLabel } from "@core/app/components/ui/field";
import type { ListOutput } from "@core/src/features/products/application/list";
import type { RestockLevel, VariantStockItem } from "@core/src/features/products/application/list-variants-by-stock-level";
import type { CategoryId } from "@core/src/features/products/domain/category";
import { productCategories } from "@core/src/features/products/product-categories";
import { privateUserContext } from "@core/app/private-user-context";
import { productEditing, productStockLevels } from "@core/src/features/products/product-editing";
import { offeredWarehouses, requireStockPlaces, requireStockScope } from "@core/app/stock-places";
import { NoWarehouseNotice } from "@core/src/features/products/presentation/no-warehouse-notice";
import { requirePagePermission } from "@core/app/page-access";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";

export async function loader({ request, context }: LoaderFunctionArgs) {
  requirePagePermission(context, "products.view");
  const { company, permissions } = context.get(privateUserContext);
  const query = new URL(request.url).searchParams;
  const numberParam = (key: string) => { const value = query.get(key); return value && /^[1-9]\d*$/.test(value) ? Number(value) : NaN; };
  const categoryParam = query.get("category");
  // Any other value is refused by the listing's own rules.
  const level = (query.get("stock") || undefined) as RestockLevel | undefined;
  const input = {
    ...(categoryParam ? { categoryId: categoryParam as CategoryId } : {}),
    ...(query.has("search") ? { search: query.get("search")! } : {}),
    ...(query.has("page") ? { page: numberParam("page") } : {}),
    ...(query.has("pageSize") ? { pageSize: numberParam("pageSize") } : {}),
  };
  try {
    const options = await productCategories.list();
    if (!options.success) throw new Response("No se pudo cargar el catálogo.", { status: 503 });
    const base = companyPath(new URL(request.url).pathname, company.country, "/products");
    if (categoryParam && !options.data.some((category) => category.id === categoryParam)) {
      query.delete("category");
      throw redirect(query.size ? `${base}?${query}` : base);
    }
    const places = await requireStockPlaces(context);
    const scope = requireStockScope(context, places, null, "list_products");
    const stockColumn = places.warehouses.length === 0 ? "none" as const : offeredWarehouses(places) ? "total" as const : "plain" as const;
    const refuse = (code: string) => new Response("Criterios de búsqueda no válidos.", { status: code === "VALIDATION_ERROR" ? 400 : 503 });
    const page = { canManage: permissions.includes("products.manage"), search: input.search?.trim() ?? "", base, categoryId: categoryParam ?? "", categories: options.data.map(({ id, name }) => ({ id, name })), stockColumn };
    // Without a warehouse there is no stock to filter by: everything would read as sold out.
    if (level && stockColumn !== "none") {
      const variants = await productStockLevels.list({ ...input, level }, scope);
      if (!variants.success) throw refuse(variants.error.code);
      return { ...page, stock: level, list: variants.data };
    }
    const result = await productEditing.list(input, scope);
    if (!result.success) throw new Response("Criterios de búsqueda no válidos.", { status: 400 });
    return { ...page, stock: "" as const, list: result.data };
  } catch (cause) {
    if (cause instanceof Response) throw cause;
    log.error({ event: "unable_to_list_products", err: cause }, "unable_to_list_products");
    throw new Response("No se pudo cargar el catálogo.", { status: 503 });
  }
}

export default function ProductList() {
  const { t, i18n } = useTranslation();
  const data = useLoaderData<typeof loader>();
  const { canManage, list, search, base, categories, categoryId, stock, stockColumn } = data;
  const submit = useSubmit();
  const trigger = useRef<HTMLButtonElement>(null);
  const categoryItems = [{ value: "all", label: t("productCategories.filterAll") }, ...categories.map((category) => ({ value: category.id, label: category.name }))];
  const selected = categories.find((category) => category.id === categoryId);
  const stockItems = [{ value: "all", label: t("products.stockFilter.all") }, { value: "sold_out", label: t("products.stockFilter.sold_out") }, { value: "low", label: t("products.stockFilter.low") }];
  // The new filter keeps the other one and the text typed in the search field and, having no page, starts at page 1.
  const choose = (change: Readonly<{ category?: unknown; stock?: unknown }>) => {
    const typed = trigger.current?.closest("form")?.querySelector<HTMLInputElement>('input[type="search"]')?.value.trim() ?? "";
    const next = { category: categoryId, stock, ...change };
    submit({ ...(typed ? { search: typed } : {}), ...Object.fromEntries(Object.entries(next).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== "" && entry[1] !== "all")) }, { method: "get" });
  };
  const navigation = useNavigation();
  const pages = Math.ceil(list.total / list.pageSize);
  const pageUrl = (page: number) => `${base}?${new URLSearchParams({ ...(search ? { search } : {}), ...(categoryId ? { category: categoryId } : {}), ...(stock ? { stock } : {}), page: String(page), ...(list.pageSize === 20 ? {} : { pageSize: String(list.pageSize) }) })}`;

  type Item = ListOutput["items"][number];
  const hiddenMark = (id: string) => <Badge id={`hidden-${id}`} variant="outline"><EyeOff aria-hidden="true" />{t("products.hiddenBadge")}</Badge>;
  const variantColumns: TableColumn<VariantStockItem>[] = [
    {
      id: "name",
      header: t("products.name"),
      mobile: "title",
      cell: (item) => (
        <span className="flex flex-wrap items-center gap-2">
          <TextLink asChild><Link to={`${base}/${item.productId}`} aria-describedby={item.hidden ? `hidden-${item.id}` : undefined}>{[item.productName, item.values.join(" / ")].filter(Boolean).join(" · ")}</Link></TextLink>
          {item.hidden && hiddenMark(item.id)}
        </span>
      ),
    },
    { id: "categories", header: t("productCategories.listColumn"), mobile: "description", cell: (item) => item.categories.length ? item.categories.join(", ") : "—" },
    { id: "sku", header: "SKU", mobile: "description", cell: (item) => item.sku ?? t("products.noSku") },
    { id: "price", header: t("products.salePrice"), mobile: "value", align: "right", cell: (item) => formatCurrency(item.salePrice.amount, item.salePrice.currency, i18n.language) },
    { id: "stock", header: t(stockColumn === "total" ? "products.stockTotal" : "products.stock"), mobile: "description", align: "right", cell: (item) => item.stock },
  ];
  const columns: TableColumn<Item>[] = [
    {
      id: "name",
      header: t("products.name"),
      mobile: "title",
      cell: (item) => (
        <span className="flex flex-wrap items-center gap-2">
          <TextLink asChild><Link to={`${base}/${item.id}`} aria-describedby={item.hidden ? `hidden-${item.id}` : undefined}>{item.name}</Link></TextLink>
          {item.hidden && hiddenMark(item.id)}
        </span>
      ),
    },
    {
      id: "categories",
      header: t("productCategories.listColumn"),
      mobile: "description",
      cell: (item) => item.categories.length ? item.categories.join(", ") : "—",
    },
    {
      id: "sku",
      header: "SKU",
      mobile: "description",
      cell: (item) => (item.variantCount > 1 ? t("products.multipleVariants") : item.sku ?? t("products.noSku")),
    },
    {
      id: "price",
      header: t("products.salePrice"),
      mobile: "value",
      align: "right",
      cell: (item) => item.activeVariantCount === 0 ? t("productEditor.noActiveList")
        : item.minSalePrice ? `${item.hasDifferentPrices ? t("products.from") : ""}${formatCurrency(item.minSalePrice.amount, item.minSalePrice.currency, i18n.language)}` : t("products.noPrice"),
    },
    ...(stockColumn === "none" ? [] : [{
      id: "stock",
      header: t(stockColumn === "total" ? "products.stockTotal" : "products.stock"),
      mobile: "description",
      align: "right",
      cell: (item: Item) => item.totalStock,
    } as const]),
  ];

  return <section aria-busy={navigation.state === "loading"}>
    <PageHeader>
      <PageHeader.Heading>
        <PageHeader.Title>
          {t("products.title")}
          <PageHeader.Count>{list.total}</PageHeader.Count>
        </PageHeader.Title>
      </PageHeader.Heading>
      <PageHeader.Actions>
        <Button asChild variant="outline"><Link to={`${base}/stock-movements`}>{t("stock.historyTitle")}</Link></Button>
        {canManage && <>
          <Button asChild variant="outline"><Link to={`${base}/categories`}>{t("productCategories.screenButton")}</Link></Button>
          <Button asChild><Link to={`${base}/new`}>{t("products.new")}</Link></Button>
        </>}
      </PageHeader.Actions>
    </PageHeader>
    {stockColumn === "none" && <NoWarehouseNotice />}
    <FilterBar searchName="search" searchValue={search} searchLabel={t("products.searchLabel")} submitLabel={t("products.search")}
      hiddenFields={[...(categoryId ? [{ name: "category", value: categoryId }] : []), ...(stock ? [{ name: "stock", value: stock }] : [])]}
      filters={<div className="flex flex-col gap-3 sm:flex-row">
        <Field className="sm:w-56">
          <FieldLabel htmlFor="category-filter">{t("productCategories.filterLabel")}</FieldLabel>
          <Select items={categoryItems} value={categoryId || "all"} onValueChange={(category) => choose({ category })}>
            <SelectTrigger id="category-filter" ref={trigger}><SelectValue /></SelectTrigger>
            <SelectContent>{categoryItems.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
        {stockColumn !== "none" && <Field className="sm:w-44">
          <FieldLabel htmlFor="stock-filter">{t("products.stockFilter.label")}</FieldLabel>
          <Select items={stockItems} value={stock || "all"} onValueChange={(value) => choose({ stock: value })}>
            <SelectTrigger id="stock-filter"><SelectValue /></SelectTrigger>
            <SelectContent>{stockItems.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
          </Select>
        </Field>}
      </div>} />
    {data.stock
      ? <DataTable className="mt-6" columns={variantColumns} caption={t("products.caption")} getRowId={(item) => item.id} data={data.list.items}
          emptyMessage={t(`products.emptyVariants.${search || categoryId ? "filtered" : data.stock}`)} />
      : <DataTable
          className="mt-6"
          columns={columns}
          caption={t("products.caption")}
          getRowId={(item) => item.id}
          data={data.list.items}
          emptyMessage={selected
            ? t(search ? "productCategories.listEmptySearch" : "productCategories.listEmpty", { name: selected.name, search })
            : search
            ? t("products.emptySearch")
            : <>{t("products.empty")}{canManage && <><TextLink asChild><Link to={`${base}/new`}>{t("products.createFirst")}</Link></TextLink>.</>}</>}
        />}
    {pages > 1 && <Pagination aria-label={t("products.pages")} className="mt-6">
      <PaginationContent>
        {Array.from({ length: pages }, (_, index) => index + 1).map((page) => <PaginationItem key={page}>
          <PaginationLink asChild isActive={page === list.page}><Link to={pageUrl(page)} aria-label={t("products.page", { page })}>{page}</Link></PaginationLink>
        </PaginationItem>)}
      </PaginationContent>
    </Pagination>}
  </section>;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const refusal = sectionRefusalOf(error);
  if (refusal) return <SectionRefused reason={refusal} />;
  const invalid = isRouteErrorResponse(error) && error.status === 400;
  return (
    <ErrorState
      title={invalid ? t("products.invalidSearch") : t("products.loadError")}
      description={invalid ? t("products.invalidSearchDescription") : t("common.retry")}
      action={
        <Button asChild variant="outline">
          <a href={invalid ? "?" : ""}>{invalid ? t("products.backCatalog") : t("products.retry")}</a>
        </Button>
      }
    />
  );
}
