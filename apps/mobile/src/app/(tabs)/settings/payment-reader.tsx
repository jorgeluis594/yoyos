import { useMemo } from "react";
import { useRouter } from "expo-router";
import { paymentReaderControllerFor } from "@mobile/composition/payment-reader-controller";
import { PaymentReaderScreen } from "@mobile/features/payment-reader/presentation/payment-reader-screen";
import { readerOwnerKey } from "@mobile/features/payment-reader/domain/reader-owner";
import { useAccess } from "@mobile/features/users/presentation/access-provider";

export default function PaymentReaderRoute() {
  const router = useRouter();
  const { state } = useAccess();
  const accountKey = state.status === "ready" ? readerOwnerKey(state.user.id, state.company.id) : null;
  const country = state.status === "ready" ? state.company.country : null;
  const controller = useMemo(() => (accountKey && country ? paymentReaderControllerFor({ accountKey, country }) : null), [accountKey, country]);
  return <PaymentReaderScreen controller={controller} onClose={() => router.back()} />;
}
