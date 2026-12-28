import { isRouteErrorResponse, useLoaderData, type LoaderFunctionArgs } from "react-router";
import { customerListLoaderSchema, customerListQuerySchema } from "@shared/contracts/customers";
import { salesCalendarDay } from "@shared/orders-date";
import { companyPath } from "@core/app/locale";
import { privateUserContext } from "@core/app/private-user-context";
import { log } from "@core/src/shared/infrastructure/logger";
import { listCustomers } from "@core/src/features/customers/composition";
import { customerListFilter } from "@core/src/features/customers/domain/customer-list-search";
import { toCustomerListJson } from "@core/src/features/customers/presentation/customer-section-json";
import { CustomerList, CustomerListError } from "@core/src/features/customers/presentation/customer-list";
import { requirePagePermission } from "@core/app/page-access";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";

export async function loader({ request, context }: LoaderFunctionArgs) {
  requirePagePermission(context, "customers.manage");
  const started = performance.now();
  const url = new URL(request.url);
  const query = customerListQuerySchema.safeParse({ search: url.searchParams.get("search") ?? undefined, page: url.searchParams.get("page") ?? undefined });
  if (!query.success) throw new Response("INVALID_QUERY", { status: 400 });
  const { company, user } = context.get(privateUserContext);
  const filter = customerListFilter(query.data.search);
  const result = await listCustomers({ filter, page: query.data.page }, { companyId: company.id, userId: user.id });
  if (!result.success) {
    log.error({ event: "customer_list_failed", companyId: company.id, errorCode: result.error.code }, "Unable to list customers");
    throw new Response(result.error.message, { status: result.error.code === "INVALID_CRITERIA" ? 400 : 503 });
  }
  log.debug({ event: "customer_list_loaded", companyId: company.id, page: result.data.page, resultCount: result.data.items.length, total: result.data.total,
    searched: filter.kind !== "all", durationMs: Math.round(performance.now() - started) }, "customer_list_loaded");
  return customerListLoaderSchema.parse({ list: toCustomerListJson(result.data), search: query.data.search ?? "",
    base: companyPath(url.pathname, company.country, "/customers"), today: salesCalendarDay(new Date()) });
}

export default function CustomerListRoute() {
  return <CustomerList data={useLoaderData<typeof loader>()} />;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const refusal = sectionRefusalOf(error);
  if (refusal) return <SectionRefused reason={refusal} />;
  return <CustomerListError invalid={isRouteErrorResponse(error) && error.status === 400} />;
}
