import type { LoaderFunctionArgs } from "react-router";
import { requirePagePermission } from "@core/app/page-access";
import { PaymentMethodsScreen } from "@core/src/features/companies/presentation/payment-methods-screen";

export function loader({ context }: LoaderFunctionArgs) {
  requirePagePermission(context, "settings.manage");
  return null;
}

// The private layout checks the session; the list is read by the browser from /api/company/payment-methods.
export default function PaymentSettings() {
  return <PaymentMethodsScreen />;
}
