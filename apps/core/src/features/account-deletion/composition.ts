import { deleteAccount, findAccountToDelete, type AccountToDelete } from "@core/src/features/account-deletion/application/delete-account";
import { deleteLooseAccount, eraseAccount, findAccountByEmail } from "@core/src/features/account-deletion/infrastructure/account-repository";
import { createBusinessEraser } from "@core/src/features/account-deletion/infrastructure/business-eraser";
import { removePersonName } from "@core/src/features/account-deletion/infrastructure/person-names";
import { companyMembership } from "@core/src/features/team/composition";
import { deleteCompanyJobs } from "@core/src/shared/events/infrastructure/company-jobs";
import { deleteImageFile } from "@core/src/shared/images";

/** Used only by the operator command: no route and no tool reaches it. */
export const accountDeletion = {
  find: (email: string) => findAccountToDelete(email, { findAccountByEmail, findMembers: companyMembership.findMembers }),
  delete: (account: AccountToDelete) => deleteAccount(account, {
    transaction: companyMembership.transaction, lockCompany: companyMembership.lockCompany, findMembers: companyMembership.findMembers,
    eraseAccount, removePersonName, deleteLooseAccount, clock: () => new Date(),
  }),
};

export const businessEraser = (connectionString: string) => createBusinessEraser(connectionString, { deleteFile: deleteImageFile, deleteJobs: deleteCompanyJobs });
