import { z } from "zod";
import { currencies } from "@shared/money";

/** The routes of the register are used only by the web, so their schemas live here and not in `shared/contracts`. */
export const cashRegisterActionSchema = z.strictObject({ intent: z.literal("open"), shiftId: z.uuid(), openingAmount: z.number() });
export type CashRegisterAction = z.infer<typeof cashRegisterActionSchema>;

const money = z.strictObject({ amount: z.number(), currency: z.enum(currencies) });
export const openShiftSchema = z.strictObject({ id: z.uuid(), openingAmount: money, openedAt: z.iso.datetime() });
export const openShiftResponseSchema = z.strictObject({ shift: openShiftSchema });
export type OpenShiftJson = z.infer<typeof openShiftSchema>;

export const shiftAlreadyOpenSchema = z.strictObject({ code: z.literal("SHIFT_ALREADY_OPEN"), openedByName: z.string(), openedAt: z.iso.datetime(), openingAmount: money });
export type ShiftAlreadyOpenJson = z.infer<typeof shiftAlreadyOpenSchema>;
export const cashRegisterErrorSchema = z.strictObject({ error: z.discriminatedUnion("code", [
  shiftAlreadyOpenSchema,
  z.strictObject({ code: z.enum(["INVALID_REQUEST", "INVALID_AMOUNT", "PERSISTENCE_UNAVAILABLE", "INVALID_STORED_DATA"]) }),
]) });
