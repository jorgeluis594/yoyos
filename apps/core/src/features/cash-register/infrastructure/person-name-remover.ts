import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import type { Unavailable } from "@core/src/features/team/application/team-ports";

/**
 * Empties the person's name in the frozen summaries of closed shifts, the only change a closed shift accepts: who opened and closed it, their
 * sales and the expenses they recorded or voided, which the summary holds by name only. An open shift keeps no name.
 */
export async function removeRegisterPersonName(companyId: CompanyId, userId: UserId): Promise<Result<null, Unavailable>> {
  requireActiveTransaction(companyId);
  try {
    await prisma.$executeRaw`UPDATE "RegisterShift" s SET summary = jsonb_set(jsonb_set(jsonb_set(jsonb_set(s.summary,
        '{openedByName}', CASE WHEN s."openedByUserId" = ${userId} THEN '""'::jsonb ELSE s.summary -> 'openedByName' END),
        '{closedByName}', CASE WHEN s."closedByUserId" = ${userId} THEN '""'::jsonb ELSE s.summary -> 'closedByName' END),
        '{summary,bySeller}', (SELECT COALESCE(jsonb_agg(CASE WHEN seller ->> 'userId' = ${userId} THEN jsonb_set(seller, '{name}', '""'::jsonb) ELSE seller END
          ORDER BY position), '[]'::jsonb) FROM jsonb_array_elements(s.summary #> '{summary,bySeller}') WITH ORDINALITY AS entry(seller, position))),
        '{summary,expenses}', (SELECT COALESCE(jsonb_agg(
          CASE WHEN r."voidedByUserId" = ${userId} AND jsonb_typeof(named.expense -> 'voided') = 'object'
            THEN jsonb_set(named.expense, '{voided,byName}', '""'::jsonb) ELSE named.expense END ORDER BY position), '[]'::jsonb)
          FROM jsonb_array_elements(s.summary #> '{summary,expenses}') WITH ORDINALITY AS entry(expense, position)
          LEFT JOIN "RegisterExpense" r ON r."companyId" = s."companyId" AND r.id = (entry.expense ->> 'id')::uuid
          CROSS JOIN LATERAL (SELECT CASE WHEN r."recordedByUserId" = ${userId} THEN jsonb_set(entry.expense, '{recordedByName}', '""'::jsonb) ELSE entry.expense END AS expense) named))
      WHERE s."companyId" = ${companyId}::uuid AND s.summary IS NOT NULL AND (s."openedByUserId" = ${userId} OR s."closedByUserId" = ${userId}
        OR s.summary #> '{summary,bySeller}' @> jsonb_build_array(jsonb_build_object('userId', ${userId}::text))
        OR EXISTS (SELECT 1 FROM "RegisterExpense" r WHERE r."companyId" = s."companyId" AND r."shiftId" = s.id
          AND (r."recordedByUserId" = ${userId} OR r."voidedByUserId" = ${userId})))`;
    return ok(null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "account_deletion_failed", userId, companyId, stage: "remove_register_names", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "account_deletion_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to remove the name from the register" });
  }
}
