import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { createPaymentReader } from "@mobile/features/payment-reader/composition";
import { readerOwnerKey } from "@mobile/features/payment-reader/domain/reader-owner";
import { can } from "@mobile/features/users/application/user-access";
import { request } from "./auth";
import { bindReaderAccountHooks } from "./reader-account-hooks";

/** The one reader of the JS context: the app and the Headless JS task share it when the app is running. */
export const paymentReader = createPaymentReader({ request, storage: SecureStore });

if (Platform.OS === "android") {
  bindReaderAccountHooks({
    // Without the permission the reader is released as on sign-out: what it had not sent is dropped.
    onSignedIn: (access) => can(access, "payment_reader.use")
      ? paymentReader.reconcileOnSignIn(readerOwnerKey(access.user.id, access.user.companyId))
      : paymentReader.releaseOnSignOut(),
    onSignedOut: () => paymentReader.releaseOnSignOut(),
    onAccessLost: () => paymentReader.releaseOnSignOut(),
  });
}
