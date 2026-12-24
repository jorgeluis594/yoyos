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
import type { CategoryId } from "@core/src/features/products/domain/category";
import { productCategories } from "@core/src/features/products/product-categories";
import { privateUserContext } from "@core/app/private-user-context";
import { productEditing } from "@core/src/features/products/product-editing";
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
    const result = await productEditing.list(input, requireStockScope(context, places, null, "list_products"));
    if (!result.success) throw new Response("Criterios de búsqueda no válidos.", { status: 400 });
    return { canManage: permissions.includes("products.manage"), list: result.data, search: input.search?.trim() ?? "", base, categoryId: categoryParam ?? "", categories: options.data.map(({ id, name }) => ({ id, name })),
      stock: places.warehouses.length === 0 ? "none" as const : offeredWarehouses(places) ? "total" as const : "plain" as const };
  } catch (cause) {
    if (cause instanceof Response) throw cause;
    log.error({ event: "unable_to_list_products", err: cause }, "unable_to_list_products");
    throw new Response("No se pudo cargar el catálogo.", { status: 503 });
  }
}

export default function ProductList() {
  const { t, i18n } = useTranslation();
  const { canManage, list, search, base, categories, categoryId, stock } = useLoaderData<typeof loader>();
  const submit = useSubmit();
  const trigger = useRef<HTMLButtonElement>(null);
  const categoryItems = [{ value: "all", label: t("productCategories.filterAll") }, ...categories.map((category) => ({ value: category.id, label: category.name }))];
  const selected = categories.find((category) => category.id === categoryId);
  // The new filter keeps the text typed in the search field and, having no page, starts at page 1.
  const chooseCategory = (value: unknown) => {
    const typed = trigger.current?.closest("form")?.querySelector<HTMLInputElement>('input[type="search"]')?.value.trim() ?? "";
    submit({ ...(typed ? { search: typed } : {}), ...(typeof value === "string" && value !== "all" ? { category: value } : {}) }, { method: "get" });
  };
  const navigation = useNavigation();
  const pages = Math.ceil(list.total / list.pageSize);
  const pageUrl = (page: number) => `${base}?${new URLSearchParams({ ...(search ? { search } : {}), ...(categoryId ? { category: categoryId } : {}), page: String(page), ...(list.pageSize === 20 ? {} : { pageSize: String(list.pageSize) }) })}`;

  type Item = (typeof list.items)[number];
  const columns: TableColumn<Item>[] = [
    {
      id: "name",
      header: t("products.name"),
      mobile: "title",
      cell: (item) => (
        <span className="flex flex-wrap items-center gap-2">
          <TextLink asChild><Link to={`${base}/${item.id}`} aria-describedby={item.hidden ? `hidden-${item.id}` : undefined}>{item.name}</Link></TextLink>
          {item.hidden && <Badge id={`hidden-${item.id}`} variant="outline"><EyeOff aria-hidden="true" />{t("products.hiddenBadge")}</Badge>}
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
    ...(stock === "none" ? [] : [{
      id: "stock",
      header: t(stock === "total" ? "products.stockTotal" : "products.stock"),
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
    {stock === "none" && <NoWarehouseNotice />}
    <FilterBar searchName="search" searchValue={search} searchLabel={t("products.searchLabel")} submitLabel={t("products.search")}
      hiddenFields={categoryId ? [{ name: "category", value: categoryId }] : []}
      filters={<Field className="sm:w-56">
        <FieldLabel htmlFor="category-filter">{t("productCategories.filterLabel")}</FieldLabel>
        <Select items={categoryItems} value={categoryId || "all"} onValueChange={chooseCategory}>
          <SelectTrigger id="category-filter" ref={trigger}><SelectValue /></SelectTrigger>
          <SelectContent>{categoryItems.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
        </Select>
      </Field>} />
    <DataTable
      className="mt-6"
      columns={columns}
      caption={t("products.caption")}
      getRowId={(item) => item.id}
      data={list.items}
      emptyMessage={selected
        ? t(search ? "productCategories.listEmptySearch" : "productCategories.listEmpty", { name: selected.name, search })
        : search
        ? t("products.emptySearch")
        : <>{t("products.empty")}{canManage && <><TextLink asChild><Link to={`${base}/new`}>{t("products.createFirst")}</Link></TextLink>.</>}</>}
    />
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
