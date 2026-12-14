import { z } from "zod";
import { orderBillingSchema } from "@shared/orders-billing";
import { internationalPhonePattern } from "@shared/phone";
import { customerDocumentSchema, customerRevisionSchema } from "@shared/contracts/customers";
import { customerOrderPageSchema } from "@shared/contracts/orders";

// Apart from `customers.ts` because it reads the orders contract, which already imports `customers.ts`.

export const customerDetailSchema = z.strictObject({
  id: z.uuid(), name: z.string(), phone: z.string().regex(internationalPhonePattern).nullable(), document: customerDocumentSchema.nullable(),
  lastDelivery: z.strictObject({ districtCode: z.string(), address: z.string() }).nullable(), lastBilling: orderBillingSchema.nullable(),
  revision: customerRevisionSchema,
});
export type CustomerDetailJson = z.output<typeof customerDetailSchema>;

export const customerDetailLoaderSchema = z.strictObject({
  customer: customerDetailSchema,
  orders: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("loaded"), list: customerOrderPageSchema }),
    z.strictObject({ kind: z.literal("failed") }),
  ]),
  base: z.string(), today: z.iso.date(),
});
export type CustomerDetailLoaderJson = z.output<typeof customerDetailLoaderSchema>;
