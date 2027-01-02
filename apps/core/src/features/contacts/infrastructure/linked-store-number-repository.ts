import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isLostConnection, isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

/** The number of a linked phone as the app last reported it, in the company's context. */
export async function saveLinkedStoreNumber(
  linked: Readonly<{ accountId: string; phoneNumber: string; reportedAt: Date }>,
): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  const { accountId: whatsappAccountId, phoneNumber, reportedAt } = linked;
  try {
    await prisma.linkedStoreNumber.upsert({
      where: { companyId_whatsappAccountId: { companyId, whatsappAccountId } },
      create: { companyId, whatsappAccountId, phoneNumber, reportedAt },
      update: { phoneNumber, reportedAt },
      select: { companyId: true },
    });
    return ok(null);
  } catch (cause) {
    if (!isPersistenceFailure(cause) && !isLostConnection(cause)) throw cause;
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "The linked number could not be saved." });
  }
}

/** Whether a phone linked with the business ever reported its number. */
export async function hasLinkedNumber(): Promise<Result<boolean, PersistenceError>> {
  try {
    return ok(await prisma.linkedStoreNumber.findFirst({ where: { companyId: getCompanyId() }, select: { companyId: true } }) !== null);
  } catch (cause) {
    if (!isPersistenceFailure(cause) && !isLostConnection(cause)) throw cause;
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "The linked numbers could not be read." });
  }
}
