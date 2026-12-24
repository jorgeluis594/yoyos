import { err, ok } from "@shared/functional";
import type { ActivePerson } from "@core/src/features/users/application/active-person";
import type { Role } from "@core/src/features/users/domain/role-permissions";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";

const columns = { id: true, name: true, companyRole: true } as const;
const person = ({ companyRole, ...row }: Readonly<{ id: string; name: string; companyRole: Role | null }>): ActivePerson => ({ ...row, role: companyRole });

/**
 * The person of the current company with this id; `null` for another company's, an unknown or a deactivated one. It reads through the tenant
 * client, so inside a transaction it takes no second connection; `user` has no RLS, so the company filter is what isolates.
 */
export async function findActivePerson(userId: string) {
  const companyId = getCompanyId();
  if (!companyId) throw new Error("Reading a person needs a company context");
  try {
    const found = await prisma.user.findFirst({ where: { id: userId, companyId, companyAccessActive: true }, select: columns });
    return ok<ActivePerson | null>(found && person(found));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_load_active_person", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_load_active_person");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to load the person" });
  }
}

/** The people of the current company who can be named as seller, by name. */
export async function listActivePeople() {
  const companyId = getCompanyId();
  if (!companyId) throw new Error("Reading the people needs a company context");
  try {
    const rows = await prisma.user.findMany({ where: { companyId, companyAccessActive: true }, select: columns, orderBy: [{ name: "asc" }, { id: "asc" }] });
    return ok<readonly ActivePerson[]>(rows.map(person));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_load_active_people", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_load_active_people");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to load the people" });
  }
}
