import { Redirect, Stack } from "expo-router";
import { InStoreSaleProvider } from "@mobile/features/in-store-sales/presentation/sale-provider";
import { useAccess, useCan, useFeature } from "@mobile/features/users/ui-composition";

export default function Layout() {
  const { state } = useAccess();
  const sells = useCan("orders.sell");
  const on = useFeature("in_store_sales");
  if (state.status !== "ready" || !sells || !on) return <Redirect href="/" />;
  // Another account on the phone starts its own sale.
  return <InStoreSaleProvider key={`${state.company.id}:${state.user.id}`}>
    <Stack screenOptions={{ headerShown: false }} />
  </InStoreSaleProvider>;
}
