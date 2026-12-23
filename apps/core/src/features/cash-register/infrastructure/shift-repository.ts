import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { currencies } from "@shared/money";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import type { CashRegisterId, OpenShift, RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import type { RegisterFailure } from "@core/src/features/cash-register/application/open-register";

const openShiftRow = z.object({ id: z.uuid(), registerId: z.uuid(), currency: z.enum(currencies), openingAmount: z.string().regex(/^\d{1,13}(\.\d{1,2})?$/),
  openedAt: z.date(), openedByUserId: z.string().min(1) });

function unavailable(companyId: CompanyId, operation: string, cause: unknown): Result<never, RegisterFailure> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "unable_to_access_register", companyId, operation, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_access_register");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to access the register" });
}

function openShift(companyId: CompanyId, row: unknown): Result<OpenShift, RegisterFailure> {
  const parsed = openShiftRow.safeParse(row);
  if (!parsed.success) {
    const shiftId = typeof row === "object" && row !== null && "id" in row ? row.id : null;
    log.error({ event: "stored_shift_invalid", companyId, shiftId }, "stored_shift_invalid");
    return err({ code: "INVALID_STORED_DATA", message: "Invalid stored shift" });
  }
  const { id, registerId, currency, openingAmount, openedAt, openedByUserId } = parsed.data;
  return ok({ status: "open", id: id as RegisterShiftId, registerId: registerId as CashRegisterId,
    openingAmount: { amount: Number(openingAmount), currency }, openedAt, openedByUserId: openedByUserId as OpenShift["openedByUserId"] });
}

/** A concurrent first opening waits on the unique main register and then reads the winner's row. */
export async function ensureMainRegister(id: CashRegisterId, createdAt: Date, companyId: CompanyId): Promise<Result<CashRegisterId, RegisterFailure>> {
  requireActiveTransaction(companyId);
  try {
    await prisma.$executeRaw`INSERT INTO "CashRegister" (id, "isMain", "createdAt") VALUES (${id}::uuid, true, ${createdAt}) ON CONFLICT DO NOTHING`;
    const main = await prisma.cashRegister.findFirstOrThrow({ where: { companyId, isMain: true }, select: { id: true } });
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

/** The open shift of the company's main register, or null when the register is closed. */
export async function findOpenShift(companyId: CompanyId): Promise<Result<OpenShift | null, RegisterFailure>> {
  try {
    const row = await prisma.registerShift.findFirst({ where: { companyId, closedAt: null, register: { isMain: true } }, select: columns });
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
