import { isRouteErrorResponse, useLoaderData, type LoaderFunctionArgs } from "react-router";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { companyPath } from "@core/app/locale";
import { limaCalendarDay } from "@shared/orders-date";
import { privateUserContext } from "@core/app/private-user-context";
import { Button } from "@core/app/components/ui/button";
import { ErrorState } from "@core/app/components/ui/error-state";
import type { PageCrumb } from "@core/app/routes/private-layout";
import { log } from "@core/src/shared/infrastructure/logger";
import { readCustomer } from "@core/src/features/customers/composition";
import { orders } from "@core/src/features/orders/composition";
import { CustomerDetail } from "@core/src/features/customers/presentation/customer-detail";
import { toOrderAggregateListJson } from "@core/src/features/orders/presentation/order-json";
import { toCustomerDetailLoaderJson } from "@core/src/features/customers/presentation/customer-section-json";

const pageSchema = z.coerce.number().int().positive().max(1_000_000).catch(1);

export async function loader({ params, request, context }: LoaderFunctionArgs) {
  const started = Date.now();
  const url = new URL(request.url);
  const { company, user } = context.get(privateUserContext);
  const access = { companyId: company.id, userId: user.id };
  const customerId = params.customerId ?? "";
  const page = pageSchema.parse(url.searchParams.get("page") ?? 1);
  // The customer and its orders read in parallel; the orders of a customer that is not found are dropped.
  const [read, found] = await Promise.all([
    readCustomer({ customerId }, access),
    orders.listAggregates({ page, customer: { kind: "customer", customerId } }, access),
  ]);
  if (!read.success) {
    if (read.error.code === "CUSTOMER_NOT_FOUND") throw new Response("CUSTOMER_NOT_FOUND", { status: 404 });
    log.error({ event: "customer_detail_failed", companyId: company.id, customerId, stage: "customer", errorCode: read.error.code }, "customer_detail_failed");
    throw new Response(read.error.message, { status: 503 });
  }
  if (!found.success) log.error({ event: "customer_detail_failed", companyId: company.id, customerId, stage: "orders", errorCode: found.error.code }, "customer_detail_failed");
  log.debug({ event: "customer_detail_loaded", companyId: company.id, customerId, ordersLoaded: found.success, orderCount: found.success ? found.data.total : 0,
    durationMs: Date.now() - started }, "customer_detail_loaded");
  return toCustomerDetailLoaderJson({ customer: read.data.customer, revision: read.data.revision, orders: found.success ? toOrderAggregateListJson(found.data) : null,
    base: companyPath(url.pathname, company.country, "/orders"), today: limaCalendarDay(new Date()) });
}

/** The top bar's breadcrumb ends with the customer's name. */
export const handle: { crumb: PageCrumb } = { crumb: (data) => typeof data === "object" && data !== null && "customer" in data && typeof data.customer === "object" && data.customer !== null
  && "name" in data.customer && typeof data.customer.name === "string" ? data.customer.name : null };

export const headers = () => ({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });

export default function CustomerDetailRoute() {
  return <CustomerDetail data={useLoaderData<typeof loader>()} />;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const missing = isRouteErrorResponse(error) && error.status === 404;
  return <ErrorState title={missing ? t("customersSection.detail.missing") : t("customersSection.detail.loadError")}
    action={<>
      {!missing && <Button asChild><a href="">{t("customersSection.detail.retry")}</a></Button>}
      <Button asChild variant="outline"><a href="./">{t("customersSection.detail.backToList")}</a></Button>
    </>} />;
}
