import * as SecureStore from "expo-secure-store";
import type { DeviceSteps, StepOutcome } from "@mobile/features/account-deletion/application/clear-device";
import { createSelectedBranchStore } from "@mobile/features/branches/infrastructure/selected-branch";
import { pendingAdditionStore, pendingOrderStore } from "@mobile/features/orders/composition-pending-sales";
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
  deleteAccountData: async ({ userId, companyId }) => {
    const results = await Promise.allSettled([
      (async () => {
        if (companyId === null) return;
        const [sales, additions] = [await pendingOrderStore.removeAll(companyId), await pendingAdditionStore.removeAll(companyId)];
        await paymentMethodsCache.clear(companyId);
        await selectedBranch.erase(`${companyId}:${userId}`);
        if (!sales.success || !additions.success) throw new Error("Unable to delete the unsent sales");
      })(),
      forgetPrinterPreference(SecureStore),
      temporaryDocuments.removeOrphans().then((removed) => { if (!removed.success) throw new Error(removed.error.message); }),
    ]);
    return results.every((result) => result.status === "fulfilled") ? "done" : "failed";
  },
};
