import * as SecureStore from "expo-secure-store";
import { checkDeletion, deleteAccount, pendingDeletion, type DeleteAccountDependencies, type DeleteAccountRequest } from "@mobile/features/account-deletion/application/delete-account";
import type { DeletionMarker } from "@mobile/features/account-deletion/domain/deletion-marker";
import { createAccountDeletionApi, createAccountExistsCheck } from "@mobile/features/account-deletion/infrastructure/account-deletion-api";
import { createDeletionMarkerStore } from "@mobile/features/account-deletion/infrastructure/deletion-marker";
import { pendingOrderStore } from "@mobile/features/orders/composition-pending-sales";
import type { CompanyId } from "@mobile/features/whatsapp/domain/ids";
import { coreUrl } from "@mobile/shared/infrastructure/core-url";
import { isOnline } from "@mobile/shared/infrastructure/is-online";
import { request } from "./auth";
import { getWhatsAppRuntime } from "./whatsapp-runtime";

const api = createAccountDeletionApi(request);
const markers = createDeletionMarkerStore(SecureStore);
const dependencies: DeleteAccountDependencies = {
  isOnline, markers, confirm: api.confirm,
  accountExists: (userId) => createAccountExistsCheck(fetch, coreUrl)(userId),
};

/** A store that cannot be read may hold something, so it warns. */
const hasUnsentSales = async (companyId: string) => {
  const sales = await pendingOrderStore.list(companyId);
  return !sales.success || sales.data.length > 0;
};
const hasUnsentMessages = async (companyId: string) => {
  try {
    const unsynced = await (await getWhatsAppRuntime()).store.hasUnsynced(companyId as CompanyId);
    return !unsynced.success || unsynced.data;
  } catch { return true; }
};

export const accountDeletion = {
  preview: api.preview,
  isOnline,
  pending: (userId: string) => pendingDeletion(userId, markers),
  send: (input: DeleteAccountRequest) => deleteAccount(input, dependencies),
  check: (marker: DeletionMarker) => checkDeletion(marker, dependencies),
  /** A deactivated person's messages are no longer read: only their sales are kept to be shown. */
  hasUnsent: async (companyId: string, deactivated: boolean) =>
    await hasUnsentSales(companyId) || !deactivated && await hasUnsentMessages(companyId),
};
