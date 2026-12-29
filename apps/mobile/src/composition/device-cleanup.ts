import * as SecureStore from "expo-secure-store";
import type { DeviceSteps, StepOutcome } from "@mobile/features/account-deletion/application/clear-device";
import { createSelectedBranchStore } from "@mobile/features/branches/infrastructure/selected-branch";
import { dismissShownNotices } from "@mobile/features/notifications/infrastructure/expo-notifications-gateway";
import { eraseNoticeRegistration } from "@mobile/features/notifications/infrastructure/push-registration-store";
import { pendingAdditionStore, pendingOrderStore } from "@mobile/features/orders/composition-pending-sales";
import { readerOwnerKey } from "@mobile/features/payment-reader/domain/reader-owner";
import { eraseReaderState } from "@mobile/features/payment-reader/infrastructure/reader-state-store";
import { forgetPrinterPreference } from "@mobile/features/printing/infrastructure/printer-preference";
import { temporaryDocuments } from "@mobile/features/printing/infrastructure/temporary-documents";
import type { RemoteRevocation } from "@mobile/features/users/application/sign-out";
import { WhatsApp } from "@mobile/modules/whatsapp";
import { cleanNotices } from "./notice-cleanup";
import { forgetPaymentMethods, paymentMethodsCache } from "./payment-methods-session";
import { readerAccountHooks } from "./reader-account-hooks";
import { whatsAppCleanup } from "./whatsapp-cleanup-hooks";
import { forgetWorkplaces } from "./workplaces-session";

/** What every sign-out clears: the places read, the notices, the payment methods and the payment reader. */
export async function signOutCleanups(revocation: RemoteRevocation): Promise<StepOutcome> {
  forgetWorkplaces();
  const results = await Promise.allSettled([cleanNotices(revocation), forgetPaymentMethods(), Promise.resolve().then(() => readerAccountHooks.onSignedOut())]);
  return results.every((result) => result.status === "fulfilled") ? "done" : "failed";
}

const selectedBranch = createSelectedBranchStore(SecureStore);
const checked = (result: Readonly<{ success: true } | { success: false; error: Readonly<{ message: string }> }>) => {
  if (!result.success) throw new Error(result.error.message);
};

export const deviceSteps: DeviceSteps = {
  unlinkWhatsApp: whatsAppCleanup.unlink,
  deleteWhatsAppDatabase: async () => { await whatsAppCleanup.deleteDatabase(); return "done"; },
  deleteWhatsAppState: async () => {
    const deleted = await WhatsApp.deleteLocalData();
    if (deleted.success) return "done";
    return deleted.error.code === "MODULE_UNAVAILABLE" ? "unsupported" : "failed";
  },
  // Core ended the session and forgot the phone's notices with the account.
  runSignOutCleanups: () => signOutCleanups("confirmed"),
  // The clean-ups of a sign-out hide some failures: what matters here is deleted again, and checked, by the marker's keys.
  deleteAccountData: async ({ userId, companyId }) => {
    const deletions: (() => Promise<unknown>)[] = [
      () => eraseNoticeRegistration(SecureStore),
      dismissShownNotices,
      () => forgetPrinterPreference(SecureStore),
      async () => checked(await temporaryDocuments.removeOrphans()),
    ];
    if (companyId !== null) deletions.push(
      async () => checked(await pendingOrderStore.removeAll(companyId)),
      async () => checked(await pendingAdditionStore.removeAll(companyId)),
      () => paymentMethodsCache.clear(companyId),
      () => selectedBranch.erase(`${companyId}:${userId}`),
      () => eraseReaderState(SecureStore, readerOwnerKey(userId, companyId)),
    );
    // Each one is settled on its own, so a failure does not skip the rest.
    const results = await Promise.allSettled(deletions.map(async (deletion) => deletion()));
    return results.every((result) => result.status === "fulfilled") ? "done" : "failed";
  },
};
