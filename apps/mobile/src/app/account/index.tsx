import { useRouter } from "expo-router";
import { AccountScreen } from "@mobile/features/account-deletion/presentation/account-screen";
import { useAccess } from "@mobile/features/users/presentation/access-provider";

export default function AccountRoute() {
  const router = useRouter();
  const { state } = useAccess();
  if (state.status !== "ready") return null;
  return <AccountScreen name={state.user.name} onDelete={() => router.push("/account/delete")} onBack={() => router.back()} />;
}
