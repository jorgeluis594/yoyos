/**
 * Dispatch days between core and its clients. Requests only add optional fields. Quotations and order answers add keys only for a client that
 * sends `deliveryDispatchHeader`: without it core answers the shapes installed apps parse.
 */
import { z } from "zod";
import { parseDispatchDate } from "@shared/dispatch-date";
import { dispatchWeekdaySchema, transitDaysSchema } from "@shared/dispatch-days";

export const deliveryDispatchHeader = "x-delivery-dispatch";

export const dispatchDateSchema = z.string().refine((value) => parseDispatchDate(value).success, { message: "Invalid dispatch date" });
/** The weekdays an option dispatches on and how long its courier takes. */
export const dispatchPlanSchema = z.strictObject({ weekdays: z.array(dispatchWeekdaySchema).min(1), transitDays: transitDaysSchema });
/** The days that can be chosen on the date of the answer. */
export const offeredDispatchSchema = z.strictObject({ days: z.array(dispatchDateSchema).min(1), transitDays: transitDaysSchema });
export const agencyLevelSchema = z.enum(["district", "province", "department"]);
export type OfferedDispatchContract = z.infer<typeof offeredDispatchSchema>;
export type AgencyLevelContract = z.infer<typeof agencyLevelSchema>;
