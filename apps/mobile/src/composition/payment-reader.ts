import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { createPaymentReader } from "@mobile/features/payment-reader/composition";
import { readerOwnerKey } from "@mobile/features/payment-reader/domain/reader-owner";
import { request } from "./auth";
import { bindReaderAccountHooks } from "./reader-account-hooks";

/** The one reader of the JS context: the app and the Headless JS task share it when the app is running. */
export const paymentReader = createPaymentReader({ request, storage: SecureStore });

if (Platform.OS === "android") {
  bindReaderAccountHooks({
    onSignedIn: (access) => paymentReader.reconcileOnSignIn(readerOwnerKey(access.user.id, access.user.companyId)),
    onSignedOut: () => paymentReader.releaseOnSignOut(),
  });
}
