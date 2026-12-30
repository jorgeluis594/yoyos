import { Redirect, Stack } from "expo-router";
import { RegisterFlowProvider } from "@/features/cash-register/presentation/register-flow";
import { RequirePermission, useFeature } from "@/features/users/presentation/use-can";

/** «Caja» is for who sells in a business that has the feature, also when either is lost while it is open. */
export default function Layout() {
  const feature = useFeature("in_store_sales");
  if (!feature) return <Redirect href="/" />;
  return <RequirePermission permission="orders.sell" fallback="/">
    <RegisterFlowProvider><Stack screenOptions={{ headerShown: false }} /></RegisterFlowProvider>
  </RequirePermission>;
}
