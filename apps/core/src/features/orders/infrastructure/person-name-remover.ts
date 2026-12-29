import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import type { Unavailable } from "@core/src/features/team/application/team-ports";

/** A column that holds one manual discount, whose giver sits under `path`. */
const discountColumn = (table: "Order" | "OrderItem", column: "discount" | "discounts", path: readonly string[], companyId: CompanyId, userId: UserId) => {
  const stored = Prisma.raw(`"${column}"`);
  const giver = [...path, "givenBy"];
  return Prisma.sql`UPDATE ${Prisma.raw(`"${table}"`)} SET ${stored} = jsonb_set(${stored}, ${[...giver, "name"]}::text[], '""'::jsonb)
    WHERE "companyId" = ${companyId}::uuid AND ${stored} #>> ${[...giver, "userId"]}::text[] = ${userId}`;
};

/**
 * A change's line as it was and as it became, both in one statement: updating a row twice in a transaction checks its foreign keys again.
 * The snapshots must keep matching their line, or undoing the change would be refused.
 */
const changedLines = (companyId: CompanyId, userId: UserId) => {
  const emptied = (column: "before" | "after") => {
    const stored = Prisma.raw(`"${column}"`);
    return Prisma.sql`CASE WHEN ${stored} #>> '{discounts,manual,givenBy,userId}' = ${userId} THEN jsonb_set(${stored}, '{discounts,manual,givenBy,name}', '""'::jsonb) ELSE ${stored} END`;
  };
  return Prisma.sql`UPDATE "OrderItemChange" SET "before" = ${emptied("before")}, "after" = ${emptied("after")}
    WHERE "companyId" = ${companyId}::uuid AND ("before" #>> '{discounts,manual,givenBy,userId}' = ${userId} OR "after" #>> '{discounts,manual,givenBy,userId}' = ${userId})`;
};

/** What a message or a seller's choice removed: the order's discount and those of its lines. */
const removedDiscountsColumn = (table: "OrderMessage" | "PendingResolution", companyId: CompanyId, userId: UserId) =>
  Prisma.sql`UPDATE ${Prisma.raw(`"${table}"`)} SET "discountsBefore" = jsonb_set(
      CASE WHEN "discountsBefore" #>> '{order,givenBy,userId}' = ${userId} THEN jsonb_set("discountsBefore", '{order,givenBy,name}', '""'::jsonb) ELSE "discountsBefore" END,
      '{lines}', (SELECT COALESCE(jsonb_agg(CASE WHEN line #>> '{manual,givenBy,userId}' = ${userId} THEN jsonb_set(line, '{manual,givenBy,name}', '""'::jsonb) ELSE line END
        ORDER BY position), '[]'::jsonb) FROM jsonb_array_elements("discountsBefore" -> 'lines') WITH ORDINALITY AS entry(line, position)))
    WHERE "companyId" = ${companyId}::uuid AND "discountsBefore" IS NOT NULL AND ("discountsBefore" #>> '{order,givenBy,userId}' = ${userId}
      OR jsonb_path_exists("discountsBefore", '$.lines[*].manual.givenBy.userId ? (@ == $id)', jsonb_build_object('id', ${userId}::text)))`;

/**
 * Empties the person's name in every copy the orders keep: the discounts they gave, as they stand, as a change of a line saw them and as a
 * message or a choice removed them. One statement per table, inside the caller's transaction.
 */
export async function removeOrderPersonName(companyId: CompanyId, userId: UserId): Promise<Result<null, Unavailable>> {
  requireActiveTransaction(companyId);
  try {
    for (const statement of [
      discountColumn("Order", "discount", [], companyId, userId),
      discountColumn("OrderItem", "discounts", ["manual"], companyId, userId),
      changedLines(companyId, userId),
      removedDiscountsColumn("OrderMessage", companyId, userId),
      removedDiscountsColumn("PendingResolution", companyId, userId),
    ]) await prisma.$executeRaw(statement);
    return ok(null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "account_deletion_failed", userId, companyId, stage: "remove_order_names", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "account_deletion_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to remove the name from the orders" });
  }
}
