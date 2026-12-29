import { useRouter } from "expo-router";
import { DeleteAccountScreen } from "@mobile/features/account-deletion/presentation/delete-account-screen";
import { useAccess } from "@mobile/features/users/presentation/access-provider";

export default function DeleteAccountRoute() {
  const router = useRouter();
  const { state } = useAccess();
  if (state.status !== "ready") return null;
  return <DeleteAccountScreen person={{ userId: state.user.id, companyId: state.company.id }} onClose={() => router.back()} />;
}
