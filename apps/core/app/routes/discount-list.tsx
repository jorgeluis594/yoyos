import { useTranslation } from "react-i18next";
import { useLoaderData, useRouteError, type ActionFunctionArgs, type ClientActionFunctionArgs, type ClientLoaderFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { countryCurrencies, type Country } from "@shared/country";
import { companyPath } from "@core/app/locale";
import { requireActionPermission, requirePagePermission } from "@core/app/page-access";
import { privateUserContext } from "@core/app/private-user-context";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";
import { Button } from "@core/app/components/ui/button";
import { ErrorState } from "@core/app/components/ui/error-state";
import { listDiscountsWithOrders } from "@core/src/composition/discount-list";
import { discounts, type DiscountAccess } from "@core/src/features/discounts/composition";
import { discountClientAction, discountClientLoader } from "@core/src/features/discounts/presentation/client-action";
import { listActionSchema, replyAction, replyError } from "@core/src/features/discounts/presentation/discount-actions";
import { parseDiscountListQuery } from "@core/src/features/discounts/presentation/discount-list-query";
import { DiscountListScreen } from "@core/src/features/discounts/presentation/discount-list-screen";
import type { CompanyId } from "@core/src/features/orders/domain/order";

export async function loader({ request, context }: LoaderFunctionArgs) {
  requirePagePermission(context, "discounts.manage");
  const url = new URL(request.url);
  if (url.searchParams.has("check")) return { check: true as const };
  const { company } = context.get(privateUserContext);
  const currency = countryCurrencies[company.country as Country];
  // The list is streamed so the page shows its skeleton meanwhile.
  const criteria = parseDiscountListQuery(url.searchParams);
  const list = listDiscountsWithOrders(criteria, { companyId: company.id as CompanyId }).then((result) => result.success ? result.data : null);
  // A rejection before the page awaits the list still has a handler; <Await> receives it all the same.
  list.catch(() => {});
  return { list, criteria, currency, listPath: companyPath(url.pathname, company.country, "/discounts") };
}

export async function action({ request, context }: ActionFunctionArgs) {
  requireActionPermission(context, request, "discounts.manage");
  const { company, user } = context.get(privateUserContext);
  const access = { companyId: company.id, userId: user.id, currency: countryCurrencies[company.country as Country] } as DiscountAccess;
  let raw: unknown;
  try { raw = await request.json(); } catch { return replyAction({ ok: false, code: "INVALID_DISCOUNT" }, 400); }
  const body = listActionSchema.safeParse(raw);
  if (!body.success) return replyAction({ ok: false, code: "INVALID_DISCOUNT" }, 400);
  const result = await discounts.switch(body.data, access);
  return result.success ? replyAction({ ok: true, state: result.data.state }) : replyError(result.error);
}

export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => discountClientAction<typeof action>({ serverAction });
export const clientLoader = ({ request, serverLoader }: ClientLoaderFunctionArgs) => discountClientLoader<typeof loader>({ request, serverLoader });

export default function DiscountList() {
  const data = useLoaderData<typeof loader>();
  // A check is asked through a fetcher, so the page's own data is always the list.
  if (data.list === undefined) return null;
  return <DiscountListScreen data={data} />;
}

export function ErrorBoundary() {
  const { t } = useTranslation();
  const refusal = sectionRefusalOf(useRouteError());
  if (refusal) return <SectionRefused reason={refusal} />;
  return <ErrorState title={t("discounts.loadError")} action={<Button asChild variant="outline"><a href="">{t("discounts.retry")}</a></Button>} />;
}
