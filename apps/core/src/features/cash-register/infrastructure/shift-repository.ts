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
import type { BranchId } from "@core/src/features/branches/domain/branch";

const openShiftRow = z.object({ id: z.uuid(), registerId: z.uuid(), branchId: z.uuid(), currency: z.enum(currencies), openingAmount: z.string().regex(/^\d{1,13}(\.\d{1,2})?$/),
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
  const { id, registerId, branchId, currency, openingAmount, openedAt, openedByUserId } = parsed.data;
  return ok({ status: "open", id: id as RegisterShiftId, registerId: registerId as CashRegisterId, branchId: branchId as BranchId,
    openingAmount: { amount: Number(openingAmount), currency }, openedAt, openedByUserId: openedByUserId as OpenShift["openedByUserId"] });
}

/**
 * The register of a branch, created at its first opening. A concurrent first opening waits on the unique register of the branch and then
 * reads the winner's row.
 */
export async function ensureBranchRegister(id: CashRegisterId, createdAt: Date, companyId: CompanyId, branchId: BranchId): Promise<Result<CashRegisterId, RegisterFailure>> {
  requireActiveTransaction(companyId);
  try {
    await prisma.$executeRaw`INSERT INTO "CashRegister" (id, "branchId", "createdAt")
      SELECT ${id}::uuid, b.id, ${createdAt} FROM "Branch" b WHERE b."companyId" = ${companyId}::uuid AND b.id = ${branchId}::uuid ON CONFLICT DO NOTHING`;
    const register = await prisma.cashRegister.findFirst({ where: { companyId, branchId }, select: { id: true } });
    if (register) return ok(register.id as CashRegisterId);
    // Branches are never deleted, so only a business left without its main one reaches this.
    log.error({ event: "main_branch_missing", companyId, stage: "ensure_register" }, "main_branch_missing");
    return err({ code: "INVALID_STORED_DATA", message: "The branch of the register does not exist" });
  } catch (cause) { return unavailable(companyId, "ensure_branch_register", cause); }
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

const columns = { id: true, registerId: true, currency: true, openingAmount: true, openedAt: true, openedByUserId: true,
  register: { select: { branchId: true } } } as const;

/** The open shift of a branch's register, or null when that register is closed. */
export async function findOpenShift(companyId: CompanyId, branchId: BranchId): Promise<Result<OpenShift | null, RegisterFailure>> {
  try {
    const found = await prisma.registerShift.findFirst({ where: { companyId, closedAt: null, register: { branchId } }, select: columns });
    if (!found) return ok(null);
    const { register, ...row } = found;
    return openShift(companyId, { ...row, branchId: register.branchId, openingAmount: row.openingAmount.toString() });
  } catch (cause) { return unavailable(companyId, "find_open_shift", cause); }
}

/**
 * Shares the open shift's row for the rest of the caller's transaction, so closing waits for it; `null` when the shift is closed, unknown or
 * another company's.
 */
export async function lockOpenShift(shiftId: RegisterShiftId, companyId: CompanyId): Promise<Result<OpenShift | null, RegisterFailure>> {
  requireActiveTransaction(companyId);
  try {
    const rows = await prisma.$queryRaw<unknown[]>`SELECT s.id, s."registerId", r."branchId", s.currency, s."openingAmount"::text AS "openingAmount", s."openedAt", s."openedByUserId"
      FROM "RegisterShift" s JOIN "CashRegister" r ON r.id = s."registerId" AND r."companyId" = s."companyId"
      WHERE s."companyId" = ${companyId}::uuid AND s.id = ${shiftId}::uuid AND s."closedAt" IS NULL FOR SHARE OF s`;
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
    const rows = await prisma.$queryRaw<unknown[]>`SELECT s.id, s."registerId", r."branchId", s.currency, s."openingAmount"::text AS "openingAmount", s."openedAt", s."openedByUserId",
      s."closedAt", s."closedByUserId", s."countedAmount"::text AS "countedAmount", s."expectedCash"::text AS "expectedCash", s.difference::text AS difference, s.summary
      FROM "RegisterShift" s JOIN "CashRegister" r ON r.id = s."registerId" AND r."companyId" = s."companyId"
      WHERE s."companyId" = ${companyId}::uuid AND s.id = ${shiftId}::uuid ${lock}`;
    return rows.length === 0 ? ok(null) : registerShift(companyId, rows[0]);
  } catch (cause) { return unavailable(companyId, operation, cause); }
}

export const findShift = (shiftId: RegisterShiftId, companyId: CompanyId) => readRegisterShift(shiftId, companyId, Prisma.empty, "find_shift");

/** Takes the shift's row alone: it waits for every charge and expense sharing it, and later ones wait and find it closed. */
export function lockShift(shiftId: RegisterShiftId, companyId: CompanyId) {
  requireActiveTransaction(companyId);
  return readRegisterShift(shiftId, companyId, Prisma.sql`FOR NO KEY UPDATE OF s`, "lock_shift");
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

const closedRow = z.object({ id: z.uuid(), branchId: z.uuid(), branchName: z.string(), currency: z.enum(currencies), openedAt: z.date(), openedByUserId: z.string().min(1), closedAt: z.date(), closedByUserId: z.string().min(1),
  difference: amountText, sold: amountText });

/** The columns the list shows, without the summaries of the whole page. `branchId` null lists every branch. */
export async function listClosedShifts(page: Readonly<{ offset: number; limit: number }>, companyId: CompanyId, branchId: BranchId | null):
  Promise<Result<Readonly<{ rows: readonly ClosedShiftRow[]; total: number }>, RegisterFailure>> {
  try {
    const ofBranch = branchId ? Prisma.sql`AND r."branchId" = ${branchId}::uuid` : Prisma.empty;
    const rows = await prisma.$queryRaw<unknown[]>`SELECT s.id, r."branchId", b.name AS "branchName", s.currency, s."openedAt", s."openedByUserId", s."closedAt", s."closedByUserId",
        s.difference::text AS difference, s.summary #>> '{summary,soldAmount,amount}' AS sold
      FROM "RegisterShift" s JOIN "CashRegister" r ON r.id = s."registerId" AND r."companyId" = s."companyId"
      JOIN "Branch" b ON b.id = r."branchId" AND b."companyId" = r."companyId"
      WHERE s."companyId" = ${companyId}::uuid AND s."closedAt" IS NOT NULL ${ofBranch} ORDER BY s."closedAt" DESC, s.id LIMIT ${page.limit} OFFSET ${page.offset}`;
    const total = await prisma.registerShift.count({ where: { companyId, closedAt: { not: null }, ...branchId ? { register: { branchId } } : {} } });
    const parsed = z.array(closedRow).safeParse(rows);
    if (!parsed.success) return invalid(companyId, null);
    return ok({ total, rows: parsed.data.map(({ currency, difference, sold, branchId: id, branchName, ...row }) => ({ id: row.id as RegisterShiftId,
      branch: { id: id as BranchId, name: branchName }, openedAt: row.openedAt,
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
