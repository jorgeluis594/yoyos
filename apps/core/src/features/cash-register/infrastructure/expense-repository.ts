import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { currencies } from "@shared/money";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import type { RegisterFailure } from "@core/src/features/cash-register/application/open-register";
import type { Expense, ExpenseId } from "@core/src/features/cash-register/domain/expense";
import type { RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import { unavailable } from "@core/src/features/cash-register/infrastructure/shift-repository";

const expenseRow = z.object({ id: z.uuid(), shiftId: z.uuid(), currency: z.enum(currencies), amount: z.string().regex(/^\d{1,13}(\.\d{1,2})?$/), motive: z.string().min(1),
  recordedAt: z.date(), recordedByUserId: z.string().min(1), voidedAt: z.date().nullable(), voidedByUserId: z.string().nullable() });

/** The currency of an expense is its shift's. */
async function readExpenses(companyId: CompanyId, filter: Readonly<{ id?: ExpenseId; shiftId?: RegisterShiftId }>, operation: string): Promise<Result<readonly Expense[], RegisterFailure>> {
  try {
    const rows = await prisma.registerExpense.findMany({ where: { companyId, ...filter }, orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
      select: { id: true, shiftId: true, amount: true, motive: true, recordedAt: true, recordedByUserId: true, voidedAt: true, voidedByUserId: true, shift: { select: { currency: true } } } });
    const parsed = z.array(expenseRow).safeParse(rows.map(({ shift, amount, ...row }) => ({ ...row, amount: amount.toString(), currency: shift.currency })));
    if (!parsed.success) {
      log.error({ event: "stored_shift_invalid", companyId, shiftId: filter.shiftId ?? rows[0]?.shiftId ?? null }, "stored_shift_invalid");
      return err({ code: "INVALID_STORED_DATA", message: "Invalid stored expense" });
    }
    return ok(parsed.data.map((row): Expense => ({ id: row.id as ExpenseId, shiftId: row.shiftId as RegisterShiftId, amount: { amount: Number(row.amount), currency: row.currency },
      motive: row.motive, recordedBy: row.recordedByUserId as UserId, recordedAt: row.recordedAt,
      voided: row.voidedAt && row.voidedByUserId ? { by: row.voidedByUserId as UserId, at: row.voidedAt } : null })));
  } catch (cause) { return unavailable(companyId, operation, cause); }
}

export const listExpenses = (shiftId: RegisterShiftId, companyId: CompanyId) => readExpenses(companyId, { shiftId }, "list_expenses");

export async function findExpense(id: ExpenseId, companyId: CompanyId): Promise<Result<Expense | null, RegisterFailure>> {
  const found = await readExpenses(companyId, { id }, "find_expense");
  return found.success ? ok(found.data[0] ?? null) : found;
}

/** `ON CONFLICT DO NOTHING` leaves the transaction usable to read the expense that has the id. */
export async function insertExpense(expense: Expense, companyId: CompanyId): Promise<Result<boolean, RegisterFailure>> {
  requireActiveTransaction(companyId);
  try {
    const inserted = await prisma.$executeRaw`INSERT INTO "RegisterExpense" (id, "shiftId", amount, motive, "recordedAt", "recordedByUserId")
      VALUES (${expense.id}::uuid, ${expense.shiftId}::uuid, ${expense.amount.amount.toFixed(2)}::decimal, ${expense.motive}, ${expense.recordedAt}, ${expense.recordedBy})
      ON CONFLICT (id) DO NOTHING`;
    return ok(inserted === 1);
  } catch (cause) { return unavailable(companyId, "insert_expense", cause); }
}

export async function markVoided(id: ExpenseId, by: UserId, at: Date, companyId: CompanyId): Promise<Result<null, RegisterFailure>> {
  requireActiveTransaction(companyId);
  try {
    await prisma.registerExpense.updateMany({ where: { companyId, id, voidedAt: null }, data: { voidedAt: at, voidedByUserId: by } });
    return ok(null);
  } catch (cause) { return unavailable(companyId, "void_expense", cause); }
}
