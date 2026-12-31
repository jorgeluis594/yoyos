import { useState } from "react";
import { data, isRouteErrorResponse, useLoaderData, useLocation, type ActionFunctionArgs, type ClientActionFunctionArgs, type ClientLoaderFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { CountryPlaces } from "@core/app/components/places";
import { companyPath } from "@core/app/locale";
import { salesCalendarDay } from "@shared/orders-date";
import { privateUserContext } from "@core/app/private-user-context";
import { Button } from "@core/app/components/ui/button";
import { ErrorState } from "@core/app/components/ui/error-state";
import type { PageCrumb } from "@core/app/routes/private-layout";
import { log } from "@core/src/shared/infrastructure/logger";
import { readCustomer } from "@core/src/features/customers/composition";
import { orders } from "@core/src/features/orders/composition";
import { CustomerDetail } from "@core/src/features/customers/presentation/customer-detail";
import { EditCustomer } from "@core/src/features/customers/presentation/edit-customer-dialog";
import { runCustomerEdit } from "@core/src/features/customers/presentation/customer-edit-action";
import { lostResponse, lostResponseStatus } from "@core/app/routes/lost-response";
import { toOrderAggregateListJson } from "@core/src/features/orders/presentation/order-json";
import { toCustomerDetailLoaderJson } from "@core/src/features/customers/presentation/customer-section-json";
import { requirePagePermission, requireActionPermission } from "@core/app/page-access";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";

const pageSchema = z.coerce.number().int().positive().max(1_000_000).catch(1);

export async function loader({ params, request, context }: LoaderFunctionArgs) {
  requirePagePermission(context, "customers.manage");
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
    base: companyPath(url.pathname, company.country, "/orders"), today: salesCalendarDay(new Date()), country: company.country });
}

export async function action({ params, request, context }: ActionFunctionArgs) {
  requireActionPermission(context, request, "customers.manage");
  const { company, user } = context.get(privateUserContext);
  const body: unknown = await request.json().catch(() => null);
  const { status, body: result } = await runCustomerEdit({ customerId: params.customerId ?? "", body }, { companyId: company.id, userId: user.id });
  return data(result, { status });
}

// A save that gets no answer is in doubt, not failed: the dialog checks the customer. The 503 keeps React Router from reloading loaders that would fail too.
export async function clientAction({ serverAction }: ClientActionFunctionArgs) {
  try { return await serverAction<typeof action>(); }
  catch (cause) {
    const lost = lostResponse(cause);
    if (!lost) throw cause;
    return data({ lost }, { status: lostResponseStatus });
  }
}

type Reloaded = Awaited<ReturnType<typeof loader>> | Readonly<{ reloadFailed: true }>;

// A read that gets no answer (offline, a gateway failing) is not a load error once the page is open: the page keeps the last customer it read,
// and the dialog's in-doubt check treats it as a check that failed.
export async function clientLoader({ serverLoader }: ClientLoaderFunctionArgs): Promise<Reloaded> {
  try { return await serverLoader<typeof loader>(); }
  catch (cause) {
    if (lostResponse(cause) === undefined) throw cause;
    return { reloadFailed: true };
  }
}

/** The top bar's breadcrumb ends with the customer's name. */
export const handle: { crumb: PageCrumb } = { crumb: (data) => typeof data === "object" && data !== null && "customer" in data && typeof data.customer === "object" && data.customer !== null
  && "name" in data.customer && typeof data.customer.name === "string" ? data.customer.name : null };

export const headers = () => ({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });

type Read = Readonly<{ data: Exclude<Reloaded, { reloadFailed: true }>; at: string }>;

export default function CustomerDetailRoute() {
  const reloaded = useLoaderData<Reloaded>();
  const { pathname, search } = useLocation();
  const address = pathname + search;
  const loaded = "reloadFailed" in reloaded ? null : reloaded;
  // The last good read stays only for the address it was read at (the dialog's re-read, or a click on the same address): another customer or
  // another orders page that gets no answer shows the load error, never the previous page's data.
  const [kept, setKept] = useState<Read | null>(loaded && { data: loaded, at: address });
  if (loaded && loaded !== kept?.data) setKept({ data: loaded, at: address });
  const shown = loaded ?? (kept?.at === address ? kept.data : null);
  if (!shown) return <DetailLoadError missing={false} />;
  return <CountryPlaces country={shown.country}>
    <CustomerDetail data={shown} dataActions={<EditCustomer customer={shown.customer} reload={{ token: reloaded, failed: loaded === null }} />} />
  </CountryPlaces>;
}

function DetailLoadError({ missing }: Readonly<{ missing: boolean }>) {
  const { t } = useTranslation();
  return <ErrorState title={missing ? t("customersSection.detail.missing") : t("customersSection.detail.loadError")}
    action={<>
      {!missing && <Button asChild><a href="">{t("customersSection.detail.retry")}</a></Button>}
      <Button asChild variant="outline"><a href="./">{t("customersSection.detail.backToList")}</a></Button>
    </>} />;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const refusal = sectionRefusalOf(error);
  if (refusal) return <SectionRefused reason={refusal} />;
  return <DetailLoadError missing={isRouteErrorResponse(error) && error.status === 404} />;
}
