import { useTranslation } from "react-i18next";
import { useLoaderData, type LoaderFunctionArgs } from "react-router";
import { PageHeader } from "@core/app/components/ui/page-header";
import { privateUserContext } from "@core/app/private-user-context";
import { companyPath } from "@core/app/locale";
import { catalogPublicationAnchor } from "@core/app/components/store-appearance-editor-actions";
import { loadStockPlaces, stockScopeOf, workplaceAccess } from "@core/src/composition/stock-places";
import { administratorDashboard } from "@core/src/composition/administrator-dashboard";
import { orderListQuery, pendingOrderFilters } from "@core/src/features/orders/presentation/order-list-filters";
import type { CompanyId, UserId } from "@shared/identity";
import type { DashboardData } from "@core/src/features/dashboard/presentation/dashboard-data";
import { DashboardView } from "@core/src/features/dashboard/presentation/dashboard-view";

/** The whole business, without a branch selector: the stock counters add up what the person's product list adds up. */
async function readBusiness(person: Parameters<typeof workplaceAccess>[0]) {
  const places = await loadStockPlaces(workplaceAccess(person));
  if (!places.success) return places;
  const scope = stockScopeOf(null, places.data, "current");
  return scope.success ? administratorDashboard.read({ companyId: person.company.id as CompanyId, userId: person.user.id as UserId }, scope.data) : scope;
}

export async function loader({ request, context }: LoaderFunctionArgs) {
  const person = context.get(privateUserContext);
  const { company, user, permissions } = person;
  // The page is for any active person: without the permission nothing of the business is read, rather than refusing the page.
  if (!permissions.includes("dashboard.view")) return { name: user.name, dashboard: null };
  const read = await readBusiness(person);
  const to = (path: string) => companyPath(new URL(request.url).pathname, company.country, path);
  const sales = (filters: keyof typeof pendingOrderFilters) => `${to("/orders")}?${orderListQuery(pendingOrderFilters[filters])}`;
  const dashboard: DashboardData = !read.success ? { kind: "unavailable" }
    : read.data.kind === "first_steps"
      ? { ...read.data, links: { newProduct: to("/products/new"), publishCatalog: `${to("/settings/store-appearance")}#${catalogPublicationAnchor}`, newSale: to("/orders/new") } }
      : { ...read.data, links: { paymentsToReview: sales("payments_to_review"), toDispatch: sales("to_dispatch"), receivable: sales("receivable"),
        soldOut: `${to("/products")}?stock=sold_out`, lowStock: `${to("/products")}?stock=low` } };
  return { name: user.name, dashboard };
}

export default function Dashboard() {
  const { t } = useTranslation();
  const { name, dashboard } = useLoaderData<typeof loader>();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader>
        <PageHeader.Heading>
          <PageHeader.Title>{t("nav.greeting", { name })}</PageHeader.Title>
          <PageHeader.Description>{t("nav.ready")}</PageHeader.Description>
        </PageHeader.Heading>
      </PageHeader>
      {dashboard && <DashboardView dashboard={dashboard} />}
    </div>
  );
}
