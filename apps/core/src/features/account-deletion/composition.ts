import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { createFixedWindowLimiter } from "@core/src/shared/infrastructure/fixed-window-limiter";
import { accountAssistantConnections } from "@core/src/features/assistants/composition";
import { findCompanyAccess } from "@core/src/features/companies/composition";
import { countTaxDocuments } from "@core/src/features/invoicing/sale-document-composition";
import { companyMembership } from "@core/src/features/team/composition";
import { offersPaymentReader } from "@core/src/features/wallet-payments/composition";
import { checkAccountDeletion } from "@core/src/features/account-deletion/application/check-account-deletion";
import { deleteAccount, type DeleteAccountInput } from "@core/src/features/account-deletion/application/delete-account";
import { previewAccountDeletion, type AccountAccess } from "@core/src/features/account-deletion/application/preview-account-deletion";
import { closeCompany, deleteLooseAccount, eraseAccounts } from "@core/src/features/account-deletion/infrastructure/account-eraser";
import { accountExists } from "@core/src/features/account-deletion/infrastructure/account-lookup";
import { checkPassword } from "@core/src/features/account-deletion/infrastructure/password-check";
import { removePersonName } from "@core/src/features/account-deletion/infrastructure/person-names";

const configuredAttempts = Number(process.env.ACCOUNT_DELETION_ATTEMPTS);
// Per process: a deploy starts the window again.
const attempts = createFixedWindowLimiter(Number.isInteger(configuredAttempts) && configuredAttempts > 0 ? configuredAttempts : 10, 15 * 60_000);

/** The lock also holds back the business's new sales, so the waits are bounded (initial values, adjustable). */
const transaction = companyMembership.transaction({ lockTimeoutMs: 2000, statementTimeoutMs: 8000, timeout: 10_000 });

const findCompany = async (companyId: CompanyId) => {
  const found = await findCompanyAccess(companyId);
  if (!found.success) return { success: false as const, error: { code: "PERSISTENCE_UNAVAILABLE" as const, message: found.error.message } };
  return ok(found.data?.company ?? null);
};

export const accountDeletion = {
  preview: (access: AccountAccess) => previewAccountDeletion(access, {
    findAccount: companyMembership.findAccount, findCompany, findMembers: companyMembership.findMembers,
    findAccountsWithAssistants: accountAssistantConnections.findAccounts, countTaxDocuments, offersPaymentReader,
  }),
  async delete(input: DeleteAccountInput, access: AccountAccess, companyId: CompanyId | null) {
    const started = Date.now();
    const actor = { userId: access.userId, companyId };
    const result = await deleteAccount(input, access, {
      takeAttempt: (userId) => attempts(userId).allowed,
      checkPassword, findAccount: companyMembership.findAccount, deleteLooseAccount, transaction,
      lockCompany: companyMembership.lockCompany, findMembers: companyMembership.findMembers,
      eraseAccounts: (id, userIds, at) => eraseAccounts(actor, id, userIds, at),
      closeCompany: (id, at) => closeCompany(actor, id, at),
      removePersonName, clock: () => new Date(),
    });
    if (result.success) log.info({ event: "account_deleted", userId: access.userId, companyId: result.data.companyId, scope: result.data.deleted,
      accounts: result.data.accounts, durationMs: Date.now() - started }, "account_deleted");
    else log.info({ event: "account_deletion_refused", ...actor, errorCode: result.error.code }, "account_deletion_refused");
    return result;
  },
  check: (userId: UserId) => checkAccountDeletion({ userId }, { accountExists }),
};
