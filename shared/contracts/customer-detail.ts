import { z } from "zod";
import { countries } from "@shared/country";
import { orderBillingSchema } from "@shared/orders-billing";
import { internationalPhonePattern } from "@shared/phone";
import { customerDocumentSchema, customerRefSchema, customerRevisionSchema } from "@shared/contracts/customers";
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
  /** The company's country: it selects the places the addresses are named with. */
  country: z.enum(countries),
});
export type CustomerDetailLoaderJson = z.output<typeof customerDetailLoaderSchema>;

// The detail's edit. Only the fields the seller changed travel: a missing key is left as it is, `null` removes the phone or the document.
export const customerEditRequestSchema = z.strictObject({
  revision: customerRevisionSchema,
  name: z.string().optional(),
  phone: z.string().regex(internationalPhonePattern).nullable().optional(),
  document: customerDocumentSchema.nullable().optional(),
});
export type CustomerEditRequest = z.output<typeof customerEditRequestSchema>;

export const customerEditFields = ["name", "phone", "document", "identifier"] as const;
export const customerEditResultSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("saved"), customer: customerDetailSchema }),
  z.strictObject({ kind: z.literal("changed"), customer: customerDetailSchema }),
  z.strictObject({ kind: z.literal("taken"), phoneOwner: customerRefSchema.nullable(), documentOwner: customerRefSchema.nullable() }),
  z.strictObject({ kind: z.literal("invalid"), fields: z.array(z.enum(customerEditFields)) }),
  z.strictObject({ kind: z.literal("not_found") }),
  z.strictObject({ kind: z.literal("unavailable") }),
]);
export type CustomerEditResult = z.output<typeof customerEditResultSchema>;
/** The HTTP status each outcome of the edit answers with. */
export const customerEditStatus: Readonly<Record<CustomerEditResult["kind"], number>> = { saved: 200, changed: 409, taken: 409, invalid: 400, not_found: 404, unavailable: 503 };
