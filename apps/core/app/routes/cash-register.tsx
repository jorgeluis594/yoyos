import { useLoaderData, useLocation, type LoaderFunctionArgs } from "react-router";
import { companyPath } from "@core/app/locale";
import { requirePageFeature, requirePagePermission } from "@core/app/page-access";
import { privateUserContext } from "@core/app/private-user-context";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";
import { CashRegisterScreen } from "@core/src/features/cash-register/presentation/cash-register-screen";

export function loader({ context }: LoaderFunctionArgs) {
  requirePagePermission(context, "orders.sell");
  requirePageFeature(context, inStoreSalesFeature);
  const { company, permissions } = context.get(privateUserContext);
  // Voiding an expense and reading earlier shifts are for who voids payments.
  const reviews = permissions.includes("payments.void");
  return { country: company.country, canVoidExpenses: reviews, mayReviewShifts: reviews };
}

export default function CashRegister() {
  const { country, canVoidExpenses, mayReviewShifts } = useLoaderData<typeof loader>();
  const { pathname } = useLocation();
  return <CashRegisterScreen canVoidExpenses={canVoidExpenses} mayReviewShifts={mayReviewShifts} shiftsHref={companyPath(pathname, country, "/cash-register/shifts")} />;
}
