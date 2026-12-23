import { useLoaderData, useLocation, type LoaderFunctionArgs } from "react-router";
import { companyPath } from "@core/app/locale";
import { privateUserContext } from "@core/app/private-user-context";
import { CashRegisterScreen } from "@core/src/features/cash-register/presentation/cash-register-screen";

export { middleware } from "@core/app/private-access";

/** What the person may do here. Every signed-in person may until roles are connected (in-store sale, last wave). */
export function loader({ context }: LoaderFunctionArgs) {
  return { country: context.get(privateUserContext).company.country, canVoidExpenses: true, mayReviewShifts: true };
}

export default function CashRegister() {
  const { country, canVoidExpenses, mayReviewShifts } = useLoaderData<typeof loader>();
  const { pathname } = useLocation();
  return <CashRegisterScreen canVoidExpenses={canVoidExpenses} mayReviewShifts={mayReviewShifts} shiftsHref={companyPath(pathname, country, "/cash-register/shifts")} />;
}
