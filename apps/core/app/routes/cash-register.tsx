import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useLoaderData, useLocation, useRevalidator, type LoaderFunctionArgs } from "react-router";
import type { CompanyId, UserId } from "@shared/identity";
import { PageHeader } from "@core/app/components/ui/page-header";
import { readSaleBranch } from "@core/src/features/branches/presentation/read-sale-branch";
import { SaleBranch, useSaleBranch } from "@core/src/features/branches/presentation/sale-branch";
import { companyPath } from "@core/app/locale";
import { requirePageFeature, requirePagePermission } from "@core/app/page-access";
import { privateUserContext } from "@core/app/private-user-context";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";
import { CashRegisterScreen } from "@core/src/features/cash-register/presentation/cash-register-screen";

export async function loader({ context, request }: LoaderFunctionArgs) {
  requirePagePermission(context, "orders.sell");
  requirePageFeature(context, inStoreSalesFeature);
  const { company, user, permissions, features } = context.get(privateUserContext);
  // Voiding an expense and reading earlier shifts are for who voids payments.
  const reviews = permissions.includes("payments.void");
  const saleBranch = await readSaleBranch({ companyId: company.id as CompanyId, userId: user.id as UserId, permissions, features }, request);
  return { country: company.country, canVoidExpenses: reviews, mayReviewShifts: reviews, saleBranch };
}

export default function CashRegister() {
  const { country, canVoidExpenses, mayReviewShifts, saleBranch } = useLoaderData<typeof loader>();
  const { pathname } = useLocation();
  const { t } = useTranslation();
  const { branch, choose, ready } = useSaleBranch(saleBranch);
  const { revalidate } = useRevalidator();
  const readBranches = useCallback(() => void revalidate(), [revalidate]);
  const branchLine = <SaleBranch choice={saleBranch} branch={branch} onChoose={choose} />;
  // Without a branch there is no register to show: which one, or why there is none.
  if (!ready) return <div className="flex flex-col gap-6">
    <PageHeader><PageHeader.Heading><PageHeader.Title>{t("cashRegister.title")}</PageHeader.Title></PageHeader.Heading></PageHeader>
    {branchLine}
  </div>;
  // One screen per branch: what was said or typed about another register does not follow.
  return <CashRegisterScreen key={branch?.id ?? "main"} canVoidExpenses={canVoidExpenses} mayReviewShifts={mayReviewShifts} branch={branch} branchLine={branchLine} onBranchRefused={readBranches}
    shiftsHref={companyPath(pathname, country, "/cash-register/shifts")} />;
}
