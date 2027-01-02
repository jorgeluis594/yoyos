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
import { promotionBodySchema, replyAction, replyError } from "@core/src/features/discounts/presentation/discount-actions";
import { PromotionForm } from "@core/src/features/discounts/presentation/promotion-form";

/** The top bar's breadcrumb ends with the title of the form: the page itself has no link back. */
export const handle: { crumb: PageCrumb } = { crumb: (data, t) => {
  if (typeof data !== "object" || data === null || !("page" in data) || typeof data.page !== "object" || data.page === null || !("promotion" in data.page)) return null;
  return data.page.promotion ? t("discounts.form.editPromotion") : t("discounts.form.newPromotion");
} };

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  requirePagePermission(context, "discounts.manage");
  const url = new URL(request.url);
  const unavailable = () => new Response("Unable to load the discount", { status: 503 });

  const search = url.searchParams.get("search");
  if (search !== null) {
    const found = await discounts.searchProducts(search.slice(0, 200));
    return { search: found.success ? found.data : null };
  }
  const readPromotion = async (id: string) => {
    if (!z.uuid().safeParse(id).success) return null;
    const found = await discounts.find("promotion", id);
    if (found.success && found.data.kind === "promotion") return found.data;
    if (!found.success && found.error.code === "DISCOUNT_NOT_FOUND") return null;
    throw unavailable();
  };
  const check = url.searchParams.get("check");
  if (check !== null) return { check: (await readPromotion(check))?.promotion ?? null };

  const found = params.discountId ? await readPromotion(params.discountId) : null;
  if (params.discountId && !found) throw new Response("Not found", { status: 404 });
  // A new discount may start from another one; saving it is a creation like any other.
  const from = params.discountId ? null : url.searchParams.get("from");
  const copied = from === null ? null : await readPromotion(from);
  if (from !== null && !copied) throw new Response("Not found", { status: 404 });
  const { company } = context.get(privateUserContext);
  return { page: {
    promotion: found?.promotion ?? null, state: found?.state ?? null, copyOf: copied?.promotion ?? null, products: (found ?? copied)?.products ?? [],
    newId: crypto.randomUUID(), today: salesCalendarDay(new Date()), currency: countryCurrencies[company.country as Country],
    listPath: companyPath(url.pathname, company.country, "/discounts"), formPath: url.pathname.replace(/\.data$/, ""),
  } };
}

export async function action({ request, context }: ActionFunctionArgs) {
  requireActionPermission(context, request, "discounts.manage");
  const { company, user } = context.get(privateUserContext);
  const access = { companyId: company.id, userId: user.id, currency: countryCurrencies[company.country as Country] } as DiscountAccess;
  let raw: unknown;
  try { raw = await request.json(); } catch { return replyAction({ ok: false, code: "INVALID_DISCOUNT" }, 400); }
  const body = promotionBodySchema.safeParse(raw);
  if (!body.success) return replyAction({ ok: false, code: "INVALID_DISCOUNT" }, 400);
  const value = body.data.value.kind === "percent" ? body.data.value
    : { kind: "amount" as const, amount: { amount: body.data.value.amount, currency: access.currency } };
  const result = await discounts.savePromotion({ ...body.data, value }, access);
  return result.success ? replyAction({ ok: true, created: result.data.created }) : replyError(result.error);
}

export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => discountClientAction<typeof action>({ serverAction });
export const clientLoader = ({ request, serverLoader }: ClientLoaderFunctionArgs) => discountClientLoader<typeof loader>({ request, serverLoader });
export const shouldRevalidate = keepAfterAction;

export default function PromotionFormRoute() {
  const data = useLoaderData<typeof loader>();
  // Searches and checks are asked through a fetcher, so the page's own data is always the form's.
  if (!data.page) return null;
  const { page } = data;
  // A reload after «Recargar» brings another version, which starts the form again from what core has.
  return <PromotionForm key={page.promotion ? `${page.promotion.id}:${page.promotion.version}:${page.state}` : `new:${page.copyOf?.id ?? ""}`} data={page} />;
}

export function ErrorBoundary() {
  const { t } = useTranslation();
  const refusal = sectionRefusalOf(useRouteError());
  if (refusal) return <SectionRefused reason={refusal} />;
  return <ErrorState title={t("discounts.loadErrorOne")} action={<Button asChild variant="outline"><a href="">{t("discounts.retry")}</a></Button>} />;
}
