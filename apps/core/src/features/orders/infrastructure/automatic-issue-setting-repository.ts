import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
type Since = Result<Date | null, PersistenceError | InvalidStoredData>;

const storedRow = z.object({ automaticIssueSince: z.date().nullable() });

function unavailable(event: string, cause: unknown, message: string) {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event, companyId: getCompanyId(), errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message });
}

function parsed(row: unknown): Since {
  const found = storedRow.safeParse(row);
  if (found.success) return ok(found.data.automaticIssueSince);
  log.error({ event: "unable_to_read_automatic_issue", companyId: getCompanyId(), errorCode: "INVALID_STORED_DATA" }, "unable_to_read_automatic_issue");
  return err({ code: "INVALID_STORED_DATA", message: "Invalid stored automatic issue setting" });
}

/** Since when the business issues by itself, or null while off. Read uncached; a failed read is never answered as off. */
export async function findAutomaticIssueSince(): Promise<Since> {
  try {
    return parsed(await prisma.company.findUnique({ where: { id: getCompanyId() }, select: { automaticIssueSince: true } }));
  } catch (cause) {
    return unavailable("unable_to_read_automatic_issue", cause, "Unable to read the automatic issue setting");
  }
}

/** The same read under a shared lock, so that switching off waits for an issue in progress, or the issue sees it off. */
export async function lockAutomaticIssueSetting(): Promise<Since> {
  requireActiveTransaction(getCompanyId());
  try {
    const rows = await prisma.$queryRaw<unknown[]>`SELECT "automaticIssueSince" FROM "Company" WHERE id = ${getCompanyId()}::uuid FOR SHARE`;
    return parsed(rows[0]);
  } catch (cause) {
    return unavailable("unable_to_lock_automatic_issue", cause, "Unable to read the automatic issue setting");
  }
}

/** Switching on writes `since` only if it was off; switching off passes null. */
export async function saveAutomaticIssueSince(since: Date | null): Promise<Result<Readonly<{ changed: boolean }>, PersistenceError>> {
  try {
    const { count } = await prisma.company.updateMany({
      where: { id: getCompanyId(), automaticIssueSince: since === null ? { not: null } : null }, data: { automaticIssueSince: since } });
    return ok({ changed: count > 0 });
  } catch (cause) {
    return unavailable("unable_to_save_automatic_issue", cause, "Unable to save the automatic issue setting");
  }
}
