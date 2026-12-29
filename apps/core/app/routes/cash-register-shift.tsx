import { useTranslation } from "react-i18next";
import { isRouteErrorResponse, Link, useLoaderData, useLocation, useRouteError, type LoaderFunctionArgs } from "react-router";
import { z } from "zod";
import type { CompanyId, UserId } from "@shared/identity";
import { companyPath } from "@core/app/locale";
import { requirePageFeature, requirePagePermission } from "@core/app/page-access";
import { privateUserContext } from "@core/app/private-user-context";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";
import { Button } from "@core/app/components/ui/button";
import { ErrorState } from "@core/app/components/ui/error-state";
import { PageHeader } from "@core/app/components/ui/page-header";
import { cashRegister } from "@core/src/features/cash-register/composition";
import type { RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import { closedShiftJson } from "@core/src/features/cash-register/presentation/register-json";
import { momentOf } from "@core/src/features/cash-register/presentation/register-format";
import { ShiftSummaryView } from "@core/src/features/cash-register/presentation/shift-summary";
import { personNameText } from "@core/src/features/users/presentation/person-name-text";

export async function loader({ params, request, context }: LoaderFunctionArgs) {
  requirePagePermission(context, "payments.void");
  requirePageFeature(context, inStoreSalesFeature);
  const { company, user } = context.get(privateUserContext);
  const id = z.uuid().safeParse(params.shiftId);
  const notFound = new Response("Shift not found", { status: 404 });
  if (!id.success) throw notFound;
  const found = await cashRegister.readShift({ shiftId: id.data as RegisterShiftId }, { companyId: company.id as CompanyId, userId: user.id as UserId, mayReviewShifts: true });
  if (!found.success) throw found.error.code === "SHIFT_NOT_FOUND" ? notFound : new Response("Unable to load the shift", { status: 503 });
  return { shift: closedShiftJson(found.data), shiftsHref: companyPath(new URL(request.url).pathname, company.country, "/cash-register/shifts") };
}

export default function CashRegisterShift() {
  const { t, i18n } = useTranslation();
  const { shift, shiftsHref } = useLoaderData<typeof loader>();
  return <div className="flex flex-col gap-6">
    <PageHeader>
      <PageHeader.Heading>
        <PageHeader.Title>{t("cashRegister.closedShift")}</PageHeader.Title>
        <PageHeader.Description>{t("cashRegister.openedBy", { name: personNameText(t, shift.openedByName), date: momentOf(shift.openedAt, i18n.language) })}
          {" · "}{t("cashRegister.closedBy", { name: personNameText(t, shift.closedByName), date: momentOf(shift.closedAt, i18n.language) })}</PageHeader.Description>
      </PageHeader.Heading>
      <PageHeader.Actions><Button asChild variant="outline"><Link to={shiftsHref}>{t("cashRegister.earlierShifts")}</Link></Button></PageHeader.Actions>
    </PageHeader>
    <ShiftSummaryView summary={shift.summary} closing={shift} />
  </div>;
}

export function ErrorBoundary() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const error = useRouteError();
  const refusal = sectionRefusalOf(error);
  if (refusal) return <SectionRefused reason={refusal} />;
  const missing = isRouteErrorResponse(error) && error.status === 404;
  return <ErrorState title={t(missing ? "cashRegister.shifts.notFound" : "cashRegister.loadError")}
    action={missing ? undefined : <Button asChild variant="outline"><a href={pathname}>{t("cashRegister.retry")}</a></Button>} />;
}
