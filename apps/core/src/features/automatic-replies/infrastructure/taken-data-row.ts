import { z } from "zod";
import type { TakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { DeliveryAgencyId } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { BuyerName, PhoneNumber } from "@core/src/features/orders/domain/checkout";

const text = z.string().min(1);
const name = text.transform((value) => value as BuyerName);
const phone = text.transform((value) => value as PhoneNumber);

/** Validates the `data` of an order taking on write and on read. */
export const takenDataSchema: z.ZodType<TakenData> = z.strictObject({
  buyerName: name.nullable(),
  phone: phone.nullable(),
  recipient: z.strictObject({ name: text.nullable(), phone: phone.nullable() }).nullable(),
  document: text.nullable(),
  method: z.enum(["home", "agency", "store"]).nullable(),
  place: z.strictObject({ district: text, province: text.nullable() }).nullable(),
  address: text.nullable(),
  agencyWords: text.nullable(),
  chosen: z.strictObject({ optionId: z.uuid().transform((value) => value as DeliveryOptionId), agencyId: z.uuid().transform((value) => value as DeliveryAgencyId).nullable(), replyId: z.uuid() }).nullable(),
  // Rows written before the handover read the language lack it.
  language: z.enum(["es", "pt"]).nullable().default(null),
});
