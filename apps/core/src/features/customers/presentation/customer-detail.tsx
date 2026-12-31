import type { ReactNode } from "react";
import { Link, useLocation, useRevalidator } from "react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { formatCurrency } from "@core/app/format-currency";
import type { CustomerDetailJson, CustomerDetailLoaderJson } from "@shared/contracts/customer-detail";
import type { Locations } from "@shared/locations";
import { usePlaces } from "@core/app/components/places";
import { deliveryAreaText } from "@core/app/components/delivery-area";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { DataTable, type TableColumn } from "@core/app/components/ui/data-table";
import { DescriptionDetails, DescriptionItem, DescriptionList, DescriptionTerm } from "@core/app/components/ui/description-list";
import { Empty, EmptyContent, EmptyDescription } from "@core/app/components/ui/empty";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Pagination, PaginationContent, PaginationItem, PaginationNext, PaginationPrevious } from "@core/app/components/ui/pagination";
import { Skeleton } from "@core/app/components/ui/skeleton";
import { TextLink } from "@core/app/components/ui/text-link";
import { billingText, documentText } from "@core/src/features/customers/presentation/customer-text";
import { DeliveryState, listDateTime, PaymentState } from "@core/app/components/order-list-cells";
import { spacedPhone } from "@core/src/shared/presentation/spaced-phone";

type Orders = Extract<CustomerDetailLoaderJson["orders"], { kind: "loaded" }>["list"];
type Order = Orders["items"][number];

const muted = (text: string) => <span className="text-muted-foreground">{text}</span>;

function DataRow({ term, children }: Readonly<{ term: string; children: ReactNode }>) {
  return <DescriptionItem><DescriptionTerm>{term}</DescriptionTerm><DescriptionDetails className="group-data-[orientation=vertical]/description-list:text-foreground">{children}</DescriptionDetails></DescriptionItem>;
}

function deliveryLines(customer: CustomerDetailJson, t: TFunction, locations: Locations | null): ReactNode {
  const delivery = customer.lastDelivery;
  if (!delivery) return muted(t("customersSection.detail.data.noDelivery"));
  const district = locations?.getDistrict(delivery.districtCode);
  return <><span className="block">{delivery.address}</span>{district && <span className="block text-muted-foreground">{deliveryAreaText(district, locations!)}</span>}</>;
}

function billingLines(customer: CustomerDetailJson, t: TFunction): ReactNode {
  const billing = customer.lastBilling;
  if (!billing) return muted(t("customersSection.detail.data.noBilling"));
  return <><span className="block">{billingText(t, billing)}</span><span className="block text-muted-foreground">{billing.name}</span>
    {billing.address && <span className="block text-muted-foreground">{billing.address}</span>}</>;
}

/** «Datos»: what the customer has, with the helpers that say where the two addresses come from. `actions` is the card's main action. */
export function CustomerDataCard({ customer, actions }: Readonly<{ customer: CustomerDetailJson; actions?: ReactNode }>) {
  const { t } = useTranslation();
  const locations = usePlaces();
  return <Card role="region" aria-labelledby="customer-data-title" className="min-w-0">
    <CardHeader className="flex-row flex-wrap items-center gap-2">
      <CardTitle id="customer-data-title" className="mr-auto">{t("customersSection.detail.data.title")}</CardTitle>
      {actions}
    </CardHeader>
    <CardContent>
      <DescriptionList orientation="vertical" className="gap-4">
        <DataRow term={t("customersSection.detail.data.name")}>{customer.name}</DataRow>
        <DataRow term={t("customersSection.detail.data.document")}>{customer.document ? documentText(t, customer.document) : muted(t("customersSection.detail.data.noDocument"))}</DataRow>
        <DataRow term={t("customersSection.detail.data.phone")}>{customer.phone
          ? <TextLink href={`tel:${customer.phone}`} className="w-fit font-normal">{spacedPhone(customer.phone)}</TextLink> : muted(t("customersSection.detail.data.noPhone"))}</DataRow>
        <DataRow term={t("customersSection.detail.data.delivery")}>{deliveryLines(customer, t, locations)}
          <span className="block text-xs text-muted-foreground">{t("customersSection.detail.data.deliveryHint")}</span></DataRow>
        <DataRow term={t("customersSection.detail.data.billing")}>{billingLines(customer, t)}
          <span className="block text-xs text-muted-foreground">{t("customersSection.detail.data.billingHint")}</span></DataRow>
      </DescriptionList>
    </CardContent>
  </Card>;
}

function OrderLink({ order, base }: Readonly<{ order: Order; base: string }>) {
  const { t } = useTranslation();
  return <TextLink asChild><Link to={`${base}/${order.id}`} aria-label={t("orders.orderNumber", { number: order.number })} className="inline-flex items-center max-md:min-h-touch">#{order.number}</Link></TextLink>;
}

function OrdersTable({ list, base, today }: Readonly<{ list: Orders; base: string; today: string }>) {
  const { t, i18n } = useTranslation();
  const mutedClass = (order: Order) => order.status === "cancelled" ? "tabular-nums text-muted-foreground" : "font-semibold tabular-nums";
  const total = (order: Order) => formatCurrency(order.total.amount, order.total.currency, i18n.language);
  const columns: TableColumn<Order>[] = [
    { id: "number", header: t("customersSection.detail.orders.columns.order"), cell: (order) => <div className="flex flex-col items-start gap-0.5">
      <OrderLink order={order} base={base} />
      <time dateTime={order.createdAt} className="text-xs text-muted-foreground">{listDateTime(order.createdAt, i18n.language, today)}</time>
    </div> },
    { id: "payment", header: t("customersSection.detail.orders.columns.payment"), cell: (order) => <PaymentState sale={order} /> },
    { id: "delivery", header: t("customersSection.detail.orders.columns.delivery"), cell: (order) => <DeliveryState sale={order} /> },
    { id: "total", header: t("customersSection.detail.orders.columns.total"), align: "right", cell: (order) => <span className={mutedClass(order)}>{total(order)}</span> },
  ];
  return <div className="order-list-section">
    <div className="order-list-table-wrap">
      <DataTable className="order-list-table" columns={columns} caption={t("customersSection.detail.orders.caption")} data={list.items} getRowId={(order) => order.id} />
    </div>
    <ul className="order-list-blocks rounded-[var(--radius-card)] border bg-card" aria-label={t("customersSection.detail.orders.caption")}>
      {list.items.map((order) => <li key={order.id} className="flex flex-col gap-1.5 border-b p-4 last:border-b-0">
        <div className="flex items-start justify-between gap-3">
          <OrderLink order={order} base={base} />
          <span className={`pt-2.5 ${mutedClass(order)}`}>{total(order)}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2"><PaymentState sale={order} /><DeliveryState sale={order} /></div>
        <time dateTime={order.createdAt} className="text-sm text-muted-foreground">{listDateTime(order.createdAt, i18n.language, today)}</time>
      </li>)}
    </ul>
  </div>;
}

function OrdersPagination({ list }: Readonly<{ list: Orders }>) {
  const { t } = useTranslation();
  // Paging keeps the list the seller came from, so «Clientes» in the breadcrumb still returns to it.
  const { state } = useLocation();
  const to = (page: number) => ({ search: page > 1 ? `?page=${page}` : "?" });
  return <Pagination aria-label={t("customersSection.detail.orders.pages")} className="mt-4 items-center justify-end gap-2">
    <span className="mr-auto text-sm text-muted-foreground">{t("orders.page", { page: list.page })}</span>
    <PaginationContent>
      {list.page > 1 && <PaginationItem><PaginationPrevious asChild><Link to={to(list.page - 1)} state={state}>{t("orders.previous")}</Link></PaginationPrevious></PaginationItem>}
      {list.page * list.pageSize < list.total && <PaginationItem><PaginationNext asChild><Link to={to(list.page + 1)} state={state}>{t("orders.next")}</Link></PaginationNext></PaginationItem>}
    </PaginationContent>
  </Pagination>;
}

function OrdersBody({ orders, base, today }: Readonly<{ orders: CustomerDetailLoaderJson["orders"]; base: string; today: string }>) {
  const { t } = useTranslation();
  const revalidator = useRevalidator();
  if (revalidator.state === "loading") return <div role="status" className="flex flex-col gap-3">
    <span className="sr-only">{t("customersSection.detail.orders.loading")}</span>
    {[0, 1, 2].map((row) => <Skeleton key={row} className="h-12 w-full" />)}
  </div>;
  if (orders.kind === "failed") return <Empty role="alert"><EmptyDescription>{t("customersSection.detail.orders.failed")}</EmptyDescription>
    <EmptyContent><Button type="button" variant="outline" onClick={() => void revalidator.revalidate()}>{t("customersSection.detail.orders.retry")}</Button></EmptyContent></Empty>;
  if (orders.list.total === 0) return <Empty><EmptyDescription>{t("customersSection.detail.orders.empty")}</EmptyDescription></Empty>;
  return <><OrdersTable list={orders.list} base={base} today={today} /><OrdersPagination list={orders.list} /></>;
}

export function CustomerOrdersCard({ orders, base, today }: Readonly<{ orders: CustomerDetailLoaderJson["orders"]; base: string; today: string }>) {
  const { t } = useTranslation();
  return <Card role="region" aria-labelledby="customer-orders-title" className="min-w-0">
    <CardHeader><CardTitle id="customer-orders-title">{orders.kind === "loaded" ? t("customersSection.detail.orders.title", { count: orders.list.total }) : t("customersSection.detail.orders.heading")}</CardTitle></CardHeader>
    <CardContent><OrdersBody orders={orders} base={base} today={today} /></CardContent>
  </Card>;
}

/** The customer's page: «Datos» and «Pedidos». The breadcrumb is the top bar's. */
export function CustomerDetail({ data, dataActions }: Readonly<{ data: CustomerDetailLoaderJson; dataActions?: ReactNode }>) {
  return <section className="flex flex-col gap-6">
    <PageHeader><PageHeader.Heading><PageHeader.Title>{data.customer.name}</PageHeader.Title></PageHeader.Heading></PageHeader>
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <CustomerDataCard customer={data.customer} actions={dataActions} />
      <CustomerOrdersCard orders={data.orders} base={data.base} today={data.today} />
    </div>
  </section>;
}
