import { z } from "zod";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { currencies } from "@shared/money";
import { summarySnapshotSchema, snapshotOf } from "@core/src/features/cash-register/infrastructure/summary-snapshot";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import type { ClosedShift, CashRegisterId, OpenShift, RegisterShift, RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import type { RegisterFailure } from "@core/src/features/cash-register/application/open-register";
import type { ClosedShiftRow } from "@core/src/features/cash-register/application/read-shifts";

const openShiftRow = z.object({ id: z.uuid(), registerId: z.uuid(), currency: z.enum(currencies), openingAmount: z.string().regex(/^\d{1,13}(\.\d{1,2})?$/),
  openedAt: z.date(), openedByUserId: z.string().min(1) });

const amountText = z.string().regex(/^-?\d{1,13}(\.\d{1,2})?$/);
const shiftRow = openShiftRow.extend({ closedAt: z.date().nullable(), closedByUserId: z.string().nullable(), countedAmount: amountText.nullable(), expectedCash: amountText.nullable(),
  difference: amountText.nullable(), summary: z.unknown() });

function invalid(companyId: CompanyId, shiftId: unknown): Result<never, RegisterFailure> {
  log.error({ event: "stored_shift_invalid", companyId, shiftId }, "stored_shift_invalid");
  return err({ code: "INVALID_STORED_DATA", message: "Invalid stored shift" });
}

export function unavailable(companyId: CompanyId, operation: string, cause: unknown): Result<never, RegisterFailure> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "unable_to_access_register", companyId, operation, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_access_register");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to access the register" });
}

function openShift(companyId: CompanyId, row: unknown): Result<OpenShift, RegisterFailure> {
  const parsed = openShiftRow.safeParse(row);
  if (!parsed.success) return invalid(companyId, typeof row === "object" && row !== null && "id" in row ? row.id : null);
  const { id, registerId, currency, openingAmount, openedAt, openedByUserId } = parsed.data;
  return ok({ status: "open", id: id as RegisterShiftId, registerId: registerId as CashRegisterId,
    openingAmount: { amount: Number(openingAmount), currency }, openedAt, openedByUserId: openedByUserId as OpenShift["openedByUserId"] });
}

/** The register of the main branch. A concurrent first opening waits on the unique register of the branch and then reads the winner's row. */
export async function ensureMainRegister(id: CashRegisterId, createdAt: Date, companyId: CompanyId): Promise<Result<CashRegisterId, RegisterFailure>> {
  requireActiveTransaction(companyId);
  try {
    await prisma.$executeRaw`INSERT INTO "CashRegister" (id, "branchId", "createdAt")
      SELECT ${id}::uuid, b.id, ${createdAt} FROM "Branch" b WHERE b."companyId" = ${companyId}::uuid AND b."isMain" ON CONFLICT DO NOTHING`;
    const main = await prisma.cashRegister.findFirstOrThrow({ where: { companyId, branch: { isMain: true } }, select: { id: true } });
    return ok(main.id as CashRegisterId);
  } catch (cause) { return unavailable(companyId, "ensure_main_register", cause); }
}

/** `ON CONFLICT DO NOTHING` covers both the open-shift index and the id, and leaves the transaction usable. */
export async function insertShift(shift: OpenShift, companyId: CompanyId): Promise<Result<boolean, RegisterFailure>> {
  requireActiveTransaction(companyId);
  try {
    const inserted = await prisma.$executeRaw`INSERT INTO "RegisterShift" (id, "registerId", currency, "openingAmount", "openedAt", "openedByUserId")
      VALUES (${shift.id}::uuid, ${shift.registerId}::uuid, ${shift.openingAmount.currency}, ${shift.openingAmount.amount.toFixed(2)}::decimal, ${shift.openedAt}, ${shift.openedByUserId})
      ON CONFLICT DO NOTHING`;
    return ok(inserted === 1);
  } catch (cause) { return unavailable(companyId, "insert_shift", cause); }
}

const columns = { id: true, registerId: true, currency: true, openingAmount: true, openedAt: true, openedByUserId: true } as const;

/** The open shift of the main branch's register, or null when the register is closed. */
export async function findOpenShift(companyId: CompanyId): Promise<Result<OpenShift | null, RegisterFailure>> {
  try {
    const row = await prisma.registerShift.findFirst({ where: { companyId, closedAt: null, register: { branch: { isMain: true } } }, select: columns });
    return row ? openShift(companyId, { ...row, openingAmount: row.openingAmount.toString() }) : ok(null);
  } catch (cause) { return unavailable(companyId, "find_open_shift", cause); }
}

/**
 * Shares the open shift's row for the rest of the caller's transaction, so closing waits for it; `null` when the shift is closed, unknown or
 * another company's.
 */
export async function lockOpenShift(shiftId: RegisterShiftId, companyId: CompanyId): Promise<Result<OpenShift | null, RegisterFailure>> {
  requireActiveTransaction(companyId);
  try {
    const rows = await prisma.$queryRaw<unknown[]>`SELECT id, "registerId", currency, "openingAmount"::text AS "openingAmount", "openedAt", "openedByUserId"
      FROM "RegisterShift" WHERE "companyId" = ${companyId}::uuid AND id = ${shiftId}::uuid AND "closedAt" IS NULL FOR SHARE`;
    return rows.length === 0 ? ok(null) : openShift(companyId, rows[0]);
  } catch (cause) { return unavailable(companyId, "lock_open_shift", cause); }
}

function registerShift(companyId: CompanyId, row: unknown): Result<RegisterShift, RegisterFailure> {
  const parsed = shiftRow.safeParse(row);
  if (!parsed.success) return invalid(companyId, typeof row === "object" && row !== null && "id" in row ? row.id : null);
  const { closedAt, closedByUserId, countedAmount, expectedCash, difference, summary, ...opening } = parsed.data;
  const open = openShift(companyId, opening);
  if (!open.success || closedAt === null) return open;
  const snapshot = summarySnapshotSchema.safeParse(summary);
  if (!snapshot.success || closedByUserId === null || countedAmount === null || expectedCash === null || difference === null) return invalid(companyId, opening.id);
  const { currency } = open.data.openingAmount;
  const money = (amount: string) => ({ amount: Number(amount), currency });
  return ok({ ...open.data, status: "closed", closedAt, closedByUserId: closedByUserId as UserId, countedAmount: money(countedAmount), expectedCash: money(expectedCash),
    difference: money(difference), ...snapshot.data });
}

/** Any shift of the company, open or closed. `lock` takes its row alone until the caller's transaction ends. */
async function readRegisterShift(shiftId: RegisterShiftId, companyId: CompanyId, lock: Prisma.Sql, operation: string): Promise<Result<RegisterShift | null, RegisterFailure>> {
  try {
    const rows = await prisma.$queryRaw<unknown[]>`SELECT id, "registerId", currency, "openingAmount"::text AS "openingAmount", "openedAt", "openedByUserId", "closedAt", "closedByUserId",
      "countedAmount"::text AS "countedAmount", "expectedCash"::text AS "expectedCash", difference::text AS difference, summary
      FROM "RegisterShift" WHERE "companyId" = ${companyId}::uuid AND id = ${shiftId}::uuid ${lock}`;
    return rows.length === 0 ? ok(null) : registerShift(companyId, rows[0]);
  } catch (cause) { return unavailable(companyId, operation, cause); }
}

export const findShift = (shiftId: RegisterShiftId, companyId: CompanyId) => readRegisterShift(shiftId, companyId, Prisma.empty, "find_shift");

/** Takes the shift's row alone: it waits for every charge and expense sharing it, and later ones wait and find it closed. */
export function lockShift(shiftId: RegisterShiftId, companyId: CompanyId) {
  requireActiveTransaction(companyId);
  return readRegisterShift(shiftId, companyId, Prisma.sql`FOR NO KEY UPDATE`, "lock_shift");
}

export async function shiftExists(shiftId: RegisterShiftId, companyId: CompanyId): Promise<Result<boolean, RegisterFailure>> {
  try { return ok((await prisma.registerShift.count({ where: { companyId, id: shiftId } })) > 0); }
  catch (cause) { return unavailable(companyId, "shift_exists", cause); }
}

export async function openedAfter(shift: ClosedShift, companyId: CompanyId): Promise<Result<boolean, RegisterFailure>> {
  try { return ok((await prisma.registerShift.count({ where: { companyId, registerId: shift.registerId, id: { not: shift.id }, openedAt: { gt: shift.openedAt } } })) > 0); }
  catch (cause) { return unavailable(companyId, "opened_after", cause); }
}

export async function storeClosure(shift: ClosedShift, companyId: CompanyId): Promise<Result<null, RegisterFailure>> {
  requireActiveTransaction(companyId);
  try {
    await prisma.registerShift.update({ where: { id: shift.id, companyId, closedAt: null }, data: { closedAt: shift.closedAt, closedByUserId: shift.closedByUserId,
      countedAmount: shift.countedAmount.amount.toFixed(2), expectedCash: shift.expectedCash.amount.toFixed(2), difference: shift.difference.amount.toFixed(2), summary: snapshotOf(shift) } });
    return ok(null);
  } catch (cause) { return unavailable(companyId, "store_closure", cause); }
}

const closedRow = z.object({ id: z.uuid(), currency: z.enum(currencies), openedAt: z.date(), openedByUserId: z.string().min(1), closedAt: z.date(), closedByUserId: z.string().min(1),
  difference: amountText, sold: amountText });

/** The columns the list shows, without the summaries of the whole page. */
export async function listClosedShifts(page: Readonly<{ offset: number; limit: number }>, companyId: CompanyId): Promise<Result<Readonly<{ rows: readonly ClosedShiftRow[]; total: number }>, RegisterFailure>> {
  try {
    const rows = await prisma.$queryRaw<unknown[]>`SELECT id, currency, "openedAt", "openedByUserId", "closedAt", "closedByUserId", difference::text AS difference,
        summary #>> '{summary,soldAmount,amount}' AS sold
      FROM "RegisterShift" WHERE "companyId" = ${companyId}::uuid AND "closedAt" IS NOT NULL ORDER BY "closedAt" DESC, id LIMIT ${page.limit} OFFSET ${page.offset}`;
    const total = await prisma.registerShift.count({ where: { companyId, closedAt: { not: null } } });
    const parsed = z.array(closedRow).safeParse(rows);
    if (!parsed.success) return invalid(companyId, null);
    return ok({ total, rows: parsed.data.map(({ currency, difference, sold, ...row }) => ({ id: row.id as RegisterShiftId, openedAt: row.openedAt,
      openedByUserId: row.openedByUserId as UserId, closedAt: row.closedAt, closedByUserId: row.closedByUserId as UserId,
      soldAmount: { amount: Number(sold), currency }, difference: { amount: Number(difference), currency } })) });
  } catch (cause) { return unavailable(companyId, "list_closed_shifts", cause); }
}

/**
 * Names through the tenant client, so reading them inside a transaction takes no second connection. `user` has no RLS: the company filter is
 * what keeps another company's people out.
 */
export async function findPeopleNames(userIds: readonly UserId[], companyId: CompanyId): Promise<Result<ReadonlyMap<string, string>, RegisterFailure>> {
  try {
    const rows = await prisma.user.findMany({ where: { id: { in: [...userIds] }, companyId }, select: { id: true, name: true } });
    return ok(new Map(rows.map((row) => [row.id, row.name])));
  } catch (cause) { return unavailable(companyId, "find_people_names", cause); }
}
