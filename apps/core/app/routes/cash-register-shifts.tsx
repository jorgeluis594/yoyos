import { useTranslation } from "react-i18next";
import { redirect, useLoaderData, useLocation, type LoaderFunctionArgs } from "react-router";
import type { CompanyId } from "@shared/identity";
import { companyPath } from "@core/app/locale";
import { privateUserContext } from "@core/app/private-user-context";
import { Button } from "@core/app/components/ui/button";
import { ErrorState } from "@core/app/components/ui/error-state";
import { cashRegister } from "@core/src/features/cash-register/composition";
import { shiftsPageSize } from "@core/src/features/cash-register/application/read-shifts";
import { shiftListSchema } from "@core/src/features/cash-register/presentation/schemas";
import { ShiftsList } from "@core/src/features/cash-register/presentation/shifts-list";

export { middleware } from "@core/app/private-access";

export async function loader({ request, context }: LoaderFunctionArgs) {
  const { company } = context.get(privateUserContext);
  const url = new URL(request.url);
  const base = companyPath(url.pathname, company.country, "/cash-register/shifts");
  const asked = url.searchParams.get("page") ?? "1";
  if (!/^[1-9]\d{0,5}$/.test(asked)) throw redirect(base);
  const listed = await cashRegister.listShifts({ page: Number(asked) }, { companyId: company.id as CompanyId });
  if (!listed.success) throw new Response("Unable to load the shifts", { status: 503 });
  const { shifts, page, total } = listed.data;
  if (shifts.length === 0 && page > 1) throw redirect(base);
  const list = shiftListSchema.parse(JSON.parse(JSON.stringify({ page, total, pageSize: shiftsPageSize,
    shifts: shifts.map(({ id, openedAt, openedByName, closedAt, closedByName, soldAmount, difference }) => ({ id, openedAt, openedByName, closedAt, closedByName, soldAmount, difference })) })));
  return { list, base, registerHref: companyPath(url.pathname, company.country, "/cash-register") };
}

export default function CashRegisterShifts() {
  const { list, base, registerHref } = useLoaderData<typeof loader>();
  return <ShiftsList list={list} base={base} registerHref={registerHref} />;
}

/** A failed read shows its own state with a retry, never an empty list. */
export function ErrorBoundary() {
  const { t } = useTranslation();
  const { pathname, search } = useLocation();
  return <ErrorState title={t("cashRegister.shifts.loadError")} action={<Button asChild variant="outline"><a href={`${pathname}${search}`}>{t("cashRegister.retry")}</a></Button>} />;
}
