import * as SecureStore from "expo-secure-store";
import { createPendingOrderConfirmationStore } from "@mobile/features/orders/infrastructure/pending-order-confirmation";

/** One store per app: its queue serializes every write. Apart from the order composition, which depends on the session that also uses it. */
export const pendingOrderStore = createPendingOrderConfirmationStore(SecureStore);
