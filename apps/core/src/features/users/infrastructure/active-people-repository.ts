import { err, ok } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";

export type ActivePerson = Readonly<{ id: string; name: string }>;

/**
 * The person of the current company with this id; `null` for another company's or an unknown one. It reads through the tenant
 * client, so inside a transaction it takes no second connection; `user` has no RLS, so the company filter is what isolates.
 */
export async function findActivePerson(userId: string) {
  const companyId = getCompanyId();
  if (!companyId) throw new Error("Reading a person needs a company context");
  try {
    return ok<ActivePerson | null>(await prisma.user.findFirst({ where: { id: userId, companyId }, select: { id: true, name: true } }));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_load_active_person", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_load_active_person");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to load the person" });
  }
}
