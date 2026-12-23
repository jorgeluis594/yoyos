import { z } from "zod";
import { currencies } from "@shared/money";
import { isNameLength } from "@core/src/features/discounts/domain/discount";
import type { DiscountPeriod, FreeDeliveryTerms, Promotion } from "@shared/discounts";

/** Rows of the discount reads, with dates and decimals sent as text. Anything else is INVALID_STORED_DATA. */
const day = z.iso.date();
const money = z.string().regex(/^\d+(\.\d{1,2})?$/).transform(Number).pipe(z.number().positive());
const name = z.string().refine(isNameLength);

export const promotionRowSchema = z.object({
  productId: z.uuid(), id: z.uuid(), name, percent: z.number().int().min(1).max(99).nullable(), amount: money.nullable(),
  currency: z.enum(currencies), startsOn: day, endsOn: day, switchedOff: z.boolean(),
}).refine((row) => (row.percent === null) !== (row.amount === null));

export const freeDeliveryRowSchema = z.object({
  id: z.uuid(), name, minimum: money, currency: z.enum(currencies), allZones: z.boolean(), zoneIds: z.array(z.uuid()),
  startsOn: day, endsOn: day.nullable(), switchedOff: z.boolean(),
});

export const sellerCapRowSchema = z.object({ percent: z.number().int().min(1).max(100).nullable() });

export function toPromotion(row: z.infer<typeof promotionRowSchema>): Readonly<{ promotion: Promotion; period: DiscountPeriod }> {
  return {
    promotion: { id: row.id, name: row.name, value: row.percent !== null ? { kind: "percent", percent: row.percent }
      : { kind: "amount", amount: { amount: row.amount!, currency: row.currency } } },
    period: { startsOn: row.startsOn, endsOn: row.endsOn, switchedOff: row.switchedOff },
  };
}

export function toFreeDelivery(row: z.infer<typeof freeDeliveryRowSchema>): Readonly<{ terms: FreeDeliveryTerms; period: DiscountPeriod }> {
  return {
    terms: { id: row.id, name: row.name, minimum: { amount: row.minimum, currency: row.currency },
      zones: row.allZones ? { kind: "all" } : { kind: "some", zoneIds: row.zoneIds } },
    period: { startsOn: row.startsOn, endsOn: row.endsOn, switchedOff: row.switchedOff },
  };
}
