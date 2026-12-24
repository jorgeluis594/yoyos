import { z } from "zod";
import { currencies } from "@shared/money";

/** The routes of the register are used only by the web, so their schemas live here and not in `shared/contracts`. */
export const cashRegisterActionSchema = z.discriminatedUnion("intent", [
  z.strictObject({ intent: z.literal("open"), shiftId: z.uuid(), openingAmount: z.number(), branchId: z.uuid().optional() }),
  z.strictObject({ intent: z.literal("expense"), expenseId: z.uuid(), shiftId: z.uuid(), amount: z.number(), motive: z.string() }),
  z.strictObject({ intent: z.literal("void_expense"), expenseId: z.uuid() }),
  z.strictObject({ intent: z.literal("close"), shiftId: z.uuid(), countedAmount: z.number(), expectedCash: z.number() }),
]);
export type CashRegisterAction = z.infer<typeof cashRegisterActionSchema>;

const money = z.strictObject({ amount: z.number(), currency: z.enum(currencies) });
export type MoneyJson = z.infer<typeof money>;
export const openShiftSchema = z.strictObject({ id: z.uuid(), openingAmount: money, openedAt: z.iso.datetime() });
export const openShiftResponseSchema = z.strictObject({ shift: openShiftSchema });
export type OpenShiftJson = z.infer<typeof openShiftSchema>;

const kind = z.enum(["digital_wallet", "bank_transfer", "cash", "card"]);
const expenseSchema = z.strictObject({ id: z.uuid(), amount: money, motive: z.string(), recordedByName: z.string(), recordedAt: z.iso.datetime(),
  voided: z.strictObject({ byName: z.string(), at: z.iso.datetime() }).nullable() });
export type ExpenseJson = z.infer<typeof expenseSchema>;

export const shiftSummarySchema = z.strictObject({
  salesCount: z.number().int(),
  soldAmount: money,
  byMethod: z.array(z.strictObject({ paymentMethodId: z.uuid().nullable(), name: z.string().nullable(), kind, amount: money })),
  cash: z.strictObject({ opening: money, received: money, expenses: money, expected: money }),
  expenses: z.array(expenseSchema),
  bySeller: z.array(z.strictObject({ userId: z.string(), name: z.string(), salesCount: z.number().int(), amount: money })),
});
export type ShiftSummaryJson = z.infer<typeof shiftSummarySchema>;

export const closedShiftSchema = z.strictObject({ id: z.uuid(), openedAt: z.iso.datetime(), openedByName: z.string(), closedAt: z.iso.datetime(), closedByName: z.string(),
  countedAmount: money, difference: money, summary: shiftSummarySchema });
export type ClosedShiftJson = z.infer<typeof closedShiftSchema>;
export const closedShiftResponseSchema = z.strictObject({ shift: closedShiftSchema });

export const registerStateSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("closed") }),
  z.strictObject({ status: z.literal("open"), shift: openShiftSchema.extend({ openedByName: z.string() }), summary: shiftSummarySchema }),
]);
export type RegisterStateJson = z.infer<typeof registerStateSchema>;

export const expenseResponseSchema = z.strictObject({ expenseId: z.uuid() });

export const shiftAlreadyOpenSchema = z.strictObject({ code: z.literal("SHIFT_ALREADY_OPEN"), openedByName: z.string(), openedAt: z.iso.datetime(), openingAmount: money });
export type ShiftAlreadyOpenJson = z.infer<typeof shiftAlreadyOpenSchema>;
export const cashRegisterErrorSchema = z.strictObject({ error: z.discriminatedUnion("code", [
  shiftAlreadyOpenSchema,
  z.strictObject({ code: z.literal("EXPECTED_CASH_CHANGED"), expectedCash: money }),
  /** `closedByName` comes with a refused closing; an opening whose id belongs to a closed shift has none. */
  z.strictObject({ code: z.literal("SHIFT_ALREADY_CLOSED"), closedByName: z.string().optional() }),
  z.strictObject({ code: z.enum(["INVALID_REQUEST", "INVALID_AMOUNT", "INVALID_EXPENSE", "SHIFT_NOT_FOUND", "SHIFT_CLOSED", "EXPENSE_NOT_FOUND", "EXPENSE_ID_CONFLICT", "PERSISTENCE_UNAVAILABLE", "INVALID_STORED_DATA", "BRANCH_NOT_ALLOWED", "BRANCH_REQUIRED"]) }),
]) });
export type CashRegisterErrorJson = z.infer<typeof cashRegisterErrorSchema>["error"];

export const shiftListSchema = z.strictObject({ page: z.number().int(), pageSize: z.number().int(), total: z.number().int(),
  shifts: z.array(z.strictObject({ id: z.uuid(), branch: z.strictObject({ id: z.uuid(), name: z.string() }), openedAt: z.iso.datetime(), openedByName: z.string(), closedAt: z.iso.datetime(), closedByName: z.string(), soldAmount: money, difference: money })) });
export type ShiftListJson = z.infer<typeof shiftListSchema>;
