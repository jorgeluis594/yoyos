/**
 * The bodies of «Caja», exchanged by core and the app; core's web page routes answer the same ones.
 * Requests are strict: an unknown field is a client bug. Responses are tolerant, so a later field does not break an installed app.
 */
import { z } from "zod";
import { moneySchema } from "@shared/contracts/money";

export const openShiftRequestSchema = z.strictObject({ shiftId: z.uuid(), openingAmount: z.number(), branchId: z.uuid().optional() });
export type OpenShiftRequest = z.infer<typeof openShiftRequestSchema>;
export const recordExpenseRequestSchema = z.strictObject({ expenseId: z.uuid(), amount: z.number(), motive: z.string() });
export type RecordExpenseRequest = z.infer<typeof recordExpenseRequestSchema>;
export const closeShiftRequestSchema = z.strictObject({ countedAmount: z.number(), expectedCash: z.number() });
export type CloseShiftRequest = z.infer<typeof closeShiftRequestSchema>;

export const openShiftSchema = z.object({ id: z.uuid(), openingAmount: moneySchema, openedAt: z.iso.datetime() });
export const openShiftResponseSchema = z.object({ shift: openShiftSchema });
export type OpenShiftJson = z.infer<typeof openShiftSchema>;

const kind = z.enum(["digital_wallet", "bank_transfer", "cash", "card"]);
const expenseSchema = z.object({ id: z.uuid(), amount: moneySchema, motive: z.string(), recordedByName: z.string(), recordedAt: z.iso.datetime(),
  voided: z.object({ byName: z.string(), at: z.iso.datetime() }).nullable() });
export type ExpenseJson = z.infer<typeof expenseSchema>;

export const shiftSummarySchema = z.object({
  salesCount: z.number().int(),
  soldAmount: moneySchema,
  byMethod: z.array(z.object({ paymentMethodId: z.uuid().nullable(), name: z.string().nullable(), kind, amount: moneySchema })),
  cash: z.object({ opening: moneySchema, received: moneySchema, expenses: moneySchema, expected: moneySchema }),
  expenses: z.array(expenseSchema),
  bySeller: z.array(z.object({ userId: z.string(), name: z.string(), salesCount: z.number().int(), amount: moneySchema })),
});
export type ShiftSummaryJson = z.infer<typeof shiftSummarySchema>;

export const closedShiftSchema = z.object({ id: z.uuid(), openedAt: z.iso.datetime(), openedByName: z.string(), closedAt: z.iso.datetime(), closedByName: z.string(),
  countedAmount: moneySchema, difference: moneySchema, summary: shiftSummarySchema });
export type ClosedShiftJson = z.infer<typeof closedShiftSchema>;
export const closedShiftResponseSchema = z.object({ shift: closedShiftSchema });

export const registerStateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("closed") }),
  z.object({ status: z.literal("open"), shift: openShiftSchema.extend({ openedByName: z.string() }), summary: shiftSummarySchema }),
]);
export type RegisterStateJson = z.infer<typeof registerStateSchema>;

export const expenseResponseSchema = z.object({ expenseId: z.uuid() });

export const shiftAlreadyOpenSchema = z.object({ code: z.literal("SHIFT_ALREADY_OPEN"), openedByName: z.string(), openedAt: z.iso.datetime(), openingAmount: moneySchema });
export type ShiftAlreadyOpenJson = z.infer<typeof shiftAlreadyOpenSchema>;
/** Why a register request was refused, with what the screen says about it. */
export const registerRefusalSchema = z.discriminatedUnion("code", [
  shiftAlreadyOpenSchema,
  z.object({ code: z.literal("EXPECTED_CASH_CHANGED"), expectedCash: moneySchema }),
  /** `closedByName` comes with a refused closing; an opening whose id belongs to a closed shift has none. */
  z.object({ code: z.literal("SHIFT_ALREADY_CLOSED"), closedByName: z.string().optional() }),
  z.object({ code: z.enum(["INVALID_REQUEST", "INVALID_AMOUNT", "INVALID_EXPENSE", "SHIFT_NOT_FOUND", "SHIFT_CLOSED", "EXPENSE_NOT_FOUND", "EXPENSE_ID_CONFLICT", "PERSISTENCE_UNAVAILABLE", "INVALID_STORED_DATA", "BRANCH_NOT_ALLOWED", "BRANCH_REQUIRED"]) }),
]);
export type RegisterRefusalJson = z.infer<typeof registerRefusalSchema>;

export const shiftListSchema = z.object({ page: z.number().int(), pageSize: z.number().int(), total: z.number().int(),
  shifts: z.array(z.object({ id: z.uuid(), branch: z.object({ id: z.uuid(), name: z.string() }), openedAt: z.iso.datetime(), openedByName: z.string(), closedAt: z.iso.datetime(), closedByName: z.string(), soldAmount: moneySchema, difference: moneySchema })) });
export type ShiftListJson = z.infer<typeof shiftListSchema>;
export type MoneyJson = z.infer<typeof moneySchema>;
