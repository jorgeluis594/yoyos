import { PaymentMethodsScreen } from "@core/src/features/companies/presentation/payment-methods-screen";

// The private layout checks the session; the list is read by the browser from /api/company/payment-methods.
export default function PaymentSettings() {
  return <PaymentMethodsScreen />;
}
