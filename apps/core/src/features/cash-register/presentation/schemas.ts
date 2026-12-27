import { z } from "zod";
import { closeShiftRequestSchema, openShiftRequestSchema, recordExpenseRequestSchema, registerRefusalSchema } from "@shared/contracts/cash-register";

/** What only the web sends and receives: one action route told apart by `intent`, and a refusal wrapped in `error`. */
export const cashRegisterActionSchema = z.discriminatedUnion("intent", [
  openShiftRequestSchema.extend({ intent: z.literal("open") }),
  recordExpenseRequestSchema.extend({ intent: z.literal("expense"), shiftId: z.uuid() }),
  z.strictObject({ intent: z.literal("void_expense"), expenseId: z.uuid() }),
  closeShiftRequestSchema.extend({ intent: z.literal("close"), shiftId: z.uuid() }),
]);
export type CashRegisterAction = z.infer<typeof cashRegisterActionSchema>;

export const cashRegisterErrorSchema = z.object({ error: registerRefusalSchema });
export type CashRegisterErrorJson = z.infer<typeof cashRegisterErrorSchema>["error"];
