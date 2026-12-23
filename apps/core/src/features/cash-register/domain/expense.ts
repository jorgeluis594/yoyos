import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import type { Currency, Money } from "@shared/money";
import type { RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";

export type ExpenseId = string & { readonly __brand: "ExpenseId" };

/** The longest motive a person can write (initial value, adjustable). */
export const maxMotiveLength = 100;

/** Cash taken out of the register during a shift. A voided one stays, and is not added. */
export type Expense = Readonly<{
  id: ExpenseId; shiftId: RegisterShiftId; amount: Money; motive: string; recordedBy: UserId; recordedAt: Date;
  voided: Readonly<{ by: UserId; at: Date }> | null;
}>;

export type InvalidExpense = Readonly<{ code: "INVALID_EXPENSE"; message: string }>;

/** 13 integer digits and 2 decimals: what `DECIMAL(15, 2)` holds. */
const expenseAmount = z.number().finite().positive().refine((value) => /^\d{1,13}(?:\.\d{1,2})?$/.test(value.toString()));
const motiveText = z.string().trim().min(1).max(maxMotiveLength);

export function parseExpense(input: Readonly<{ amount: unknown; motive: unknown }>, currency: Currency): Result<Readonly<{ amount: Money; motive: string }>, InvalidExpense> {
  const amount = expenseAmount.safeParse(input.amount), motive = motiveText.safeParse(input.motive);
  return amount.success && motive.success ? ok({ amount: { amount: amount.data, currency }, motive: motive.data }) : err({ code: "INVALID_EXPENSE", message: "Invalid expense" });
}
