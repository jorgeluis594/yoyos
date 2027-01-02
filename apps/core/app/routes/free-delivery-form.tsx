import { useTranslation } from "react-i18next";
import { useLoaderData, useRouteError, type ActionFunctionArgs, type ClientActionFunctionArgs, type ClientLoaderFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { z } from "zod";
import { countryCurrencies, type Country } from "@shared/country";
import { salesCalendarDay } from "@shared/orders-date";
import { companyPath } from "@core/app/locale";
import { requireActionPermission, requirePagePermission } from "@core/app/page-access";
import { privateUserContext } from "@core/app/private-user-context";
import type { PageCrumb } from "@core/app/routes/private-layout";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";
import { Button } from "@core/app/components/ui/button";
import { ErrorState } from "@core/app/components/ui/error-state";
import { discounts, type DiscountAccess } from "@core/src/features/discounts/composition";
import { discountClientAction, discountClientLoader, keepAfterAction } from "@core/src/features/discounts/presentation/client-action";
import { freeDeliveryBodySchema, replyAction, replyError } from "@core/src/features/discounts/presentation/discount-actions";
import { FreeDeliveryForm } from "@core/src/features/discounts/presentation/free-delivery-form";

/** The top bar's breadcrumb ends with the title of the form: the page itself has no link back. */
export const handle: { crumb: PageCrumb } = { crumb: (data, t) => {
  if (typeof data !== "object" || data === null || !("page" in data) || typeof data.page !== "object" || data.page === null || !("freeDelivery" in data.page)) return null;
  return data.page.freeDelivery ? t("discounts.form.editFreeDelivery") : t("discounts.form.newFreeDelivery");
} };

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  requirePagePermission(context, "discounts.manage");
  const url = new URL(request.url);
  const unavailable = () => new Response("Unable to load the discount", { status: 503 });
  const readFreeDelivery = async (id: string) => {
    if (!z.uuid().safeParse(id).success) return null;
    const found = await discounts.find("free_delivery", id);
    if (found.success && found.data.kind === "free_delivery") return found.data;
    if (!found.success && found.error.code === "DISCOUNT_NOT_FOUND") return null;
    throw unavailable();
  };
  const check = url.searchParams.get("check");
  if (check !== null) return { check: (await readFreeDelivery(check))?.freeDelivery ?? null };

  const found = params.discountId ? await readFreeDelivery(params.discountId) : null;
  if (params.discountId && !found) throw new Response("Not found", { status: 404 });
  // A new discount may start from another one; saving it is a creation like any other.
  const from = params.discountId ? null : url.searchParams.get("from");
  const copied = from === null ? null : await readFreeDelivery(from);
  if (from !== null && !copied) throw new Response("Not found", { status: 404 });
  const { company, user } = context.get(privateUserContext);
  const zones = await discounts.zones({ companyId: company.id, userId: user.id });
  if (!zones.success) throw unavailable();
  return { page: {
    freeDelivery: found?.freeDelivery ?? null, state: found?.state ?? null, copyOf: copied?.freeDelivery ?? null, zones: zones.data,
    newId: crypto.randomUUID(), today: salesCalendarDay(new Date()), currency: countryCurrencies[company.country as Country],
    listPath: companyPath(url.pathname, company.country, "/discounts"), formPath: url.pathname.replace(/\.data$/, ""),
    deliveryPath: companyPath(url.pathname, company.country, "/settings/delivery"),
  } };
}

export async function action({ request, context }: ActionFunctionArgs) {
  requireActionPermission(context, request, "discounts.manage");
  const { company, user } = context.get(privateUserContext);
  const access = { companyId: company.id, userId: user.id, currency: countryCurrencies[company.country as Country] } as DiscountAccess;
  let raw: unknown;
  try { raw = await request.json(); } catch { return replyAction({ ok: false, code: "INVALID_DISCOUNT" }, 400); }
  const body = freeDeliveryBodySchema.safeParse(raw);
  if (!body.success) return replyAction({ ok: false, code: "INVALID_DISCOUNT" }, 400);
  const result = await discounts.saveFreeDelivery(body.data, access);
  return result.success ? replyAction({ ok: true, created: result.data.created }) : replyError(result.error);
}

export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => discountClientAction<typeof action>({ serverAction });
export const clientLoader = ({ request, serverLoader }: ClientLoaderFunctionArgs) => discountClientLoader<typeof loader>({ request, serverLoader });
export const shouldRevalidate = keepAfterAction;

export default function FreeDeliveryFormRoute() {
  const data = useLoaderData<typeof loader>();
  if (!data.page) return null;
  const { page } = data;
  return <FreeDeliveryForm key={page.freeDelivery ? `${page.freeDelivery.id}:${page.freeDelivery.version}:${page.state}` : `new:${page.copyOf?.id ?? ""}`} data={page} />;
}

export function ErrorBoundary() {
  const { t } = useTranslation();
  const refusal = sectionRefusalOf(useRouteError());
  if (refusal) return <SectionRefused reason={refusal} />;
  return <ErrorState title={t("discounts.loadErrorOne")} action={<Button asChild variant="outline"><a href="">{t("discounts.retry")}</a></Button>} />;
}
