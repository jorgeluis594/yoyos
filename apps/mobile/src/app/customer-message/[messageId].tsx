import { useCallback } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { findCustomerMessage } from "@mobile/composition/notifications";
import { CustomerMessageScreen } from "@mobile/features/orders/presentation/customer-message-screen";
import { RequirePermission } from "@mobile/features/users/presentation/use-can";

export default function CustomerMessageRoute() {
  const router = useRouter();
  const { messageId } = useLocalSearchParams<{ messageId: string }>();
  const load = useCallback(() => findCustomerMessage(messageId), [messageId]);
  return <RequirePermission permission="chats.attend" fallback="/">
    <CustomerMessageScreen key={messageId} load={load} onBack={() => router.canGoBack() ? router.back() : router.navigate("/")}
      onOpenOrder={(id) => router.navigate({ pathname: "/orders/[id]", params: { id } })} />
  </RequirePermission>;
}
