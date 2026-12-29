import { log } from "@core/src/shared/infrastructure/logger";
import { ok, err } from "@shared/functional";
import { getCompanyId, systemPrisma } from "@core/src/shared/infrastructure/persistance";
import type { AccessLoadError } from "@core/src/features/users/application/load-user-access";

export const userRepository = {
  async findUser(userId: string) {
    try {
      return ok(await systemPrisma.user.findUnique({ where: { id: userId, deletedAt: null }, select: { id: true, name: true, emailVerified: true, companyId: true, companyRole: true, companyAccessActive: true } }));
    } catch (cause) {
      log.error({ event: "unable_to_load_authenticated_user", err: cause }, "unable_to_load_authenticated_user");
      return err<AccessLoadError>({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to load user" });
    }
  },
  /** The user table has no company isolation: the filter by `companyId` is what keeps another company's person out. */
  async isCompanyUser(userId: string, companyId: string) {
    try {
      return ok((await systemPrisma.user.count({ where: { id: userId, companyId, deletedAt: null } })) > 0);
    } catch (cause) {
      log.error({ event: "unable_to_check_company_user", err: cause }, "unable_to_check_company_user");
      return err<AccessLoadError>({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to load user" });
    }
  },
  /** Display names of the current company's users among these ids, in one query; the company filter keeps another company's user out of the answer. */
  async findUserNames(userIds: readonly string[]) {
    try {
      const rows = await systemPrisma.user.findMany({ where: { id: { in: [...userIds] }, companyId: getCompanyId() }, select: { id: true, name: true } });
      return ok<ReadonlyMap<string, string>>(new Map(rows.map((row) => [row.id, row.name])));
    } catch (cause) {
      log.error({ event: "unable_to_load_user_names", err: cause }, "unable_to_load_user_names");
      return err<AccessLoadError>({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to load users" });
    }
  },
};
