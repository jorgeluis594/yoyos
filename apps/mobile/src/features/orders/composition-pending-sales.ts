import * as SecureStore from "expo-secure-store";
import { createPendingOrderConfirmationStore } from "@mobile/features/orders/infrastructure/pending-order-confirmation";
import { createPendingAdditionStore } from "@mobile/features/orders/infrastructure/pending-addition-store";

/** One store per app: its queue serializes every write. Apart from the order composition, which depends on the session that also uses it. */
export const pendingOrderStore = createPendingOrderConfirmationStore(SecureStore);
/** The additions from the order detail whose answer is not known yet. */
export const pendingAdditionStore = createPendingAdditionStore(SecureStore);
