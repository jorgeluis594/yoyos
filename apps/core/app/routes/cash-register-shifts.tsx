import { useTranslation } from "react-i18next";
import { redirect, useLoaderData, useLocation, useRouteError, type LoaderFunctionArgs } from "react-router";
import type { CompanyId, UserId } from "@shared/identity";
import { branches } from "@core/src/features/branches/composition";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { companyPath } from "@core/app/locale";
import { requirePageFeature, requirePagePermission } from "@core/app/page-access";
import { privateUserContext } from "@core/app/private-user-context";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";
import { Button } from "@core/app/components/ui/button";
import { ErrorState } from "@core/app/components/ui/error-state";
import { cashRegister } from "@core/src/features/cash-register/composition";
import { shiftsPageSize } from "@core/src/features/cash-register/application/read-shifts";
import { shiftListSchema } from "@core/src/features/cash-register/presentation/schemas";
import { ShiftsList } from "@core/src/features/cash-register/presentation/shifts-list";

export async function loader({ request, context }: LoaderFunctionArgs) {
  requirePagePermission(context, "payments.void");
  requirePageFeature(context, inStoreSalesFeature);
  const { company, user, permissions, features } = context.get(privateUserContext);
  const workplaces = await branches.loadWorkplaces({ companyId: company.id as CompanyId, userId: user.id as UserId, permissions, features });
  if (!workplaces.success) throw new Response("Unable to load the shifts", { status: 503 });
  const options = workplaces.data.enabled ? workplaces.data.branches.map(({ id, name }) => ({ id, name })) : [];
  const url = new URL(request.url);
  const base = companyPath(url.pathname, company.country, "/cash-register/shifts");
  const asked = url.searchParams.get("page") ?? "1";
  if (!/^[1-9]\d{0,5}$/.test(asked)) throw redirect(base);
  const branch = url.searchParams.get("branch");
  // Only a branch of the business filters the list; any other value goes back to all of them.
  if (branch !== null && !options.some((option) => option.id === branch)) throw redirect(base);
  const listed = await cashRegister.listShifts({ page: Number(asked), branchId: branch as BranchId | null },
    { companyId: company.id as CompanyId, userId: user.id as UserId, permissions, features });
  if (!listed.success) throw new Response("Unable to load the shifts", { status: 503 });
  const { shifts, page, total } = listed.data;
  if (shifts.length === 0 && page > 1) throw redirect(branch ? `${base}?branch=${branch}` : base);
  const list = shiftListSchema.parse(JSON.parse(JSON.stringify({ page, total, pageSize: shiftsPageSize,
    shifts: shifts.map(({ id, branch: of, openedAt, openedByName, closedAt, closedByName, soldAmount, difference }) => ({ id, branch: of, openedAt, openedByName, closedAt, closedByName, soldAmount, difference })) })));
  return { list, base, registerHref: companyPath(url.pathname, company.country, "/cash-register"), branches: options, branch };
}

export default function CashRegisterShifts() {
  const { list, base, registerHref, branches: options, branch } = useLoaderData<typeof loader>();
  return <ShiftsList list={list} base={base} registerHref={registerHref} branches={options} branch={branch} />;
}

/** A failed read shows its own state with a retry, never an empty list. */
export function ErrorBoundary() {
  const { t } = useTranslation();
  const { pathname, search } = useLocation();
  const refusal = sectionRefusalOf(useRouteError());
  if (refusal) return <SectionRefused reason={refusal} />;
  return <ErrorState title={t("cashRegister.shifts.loadError")} action={<Button asChild variant="outline"><a href={`${pathname}${search}`}>{t("cashRegister.retry")}</a></Button>} />;
}
