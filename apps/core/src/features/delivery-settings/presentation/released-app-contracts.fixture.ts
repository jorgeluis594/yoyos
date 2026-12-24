/**
 * The answers as the released app parses them, copied from `fd91cd8a9`. Never import the current contracts here: these schemas stand for code already
 * installed on phones.
 */
import { z } from "zod";

const money = z.strictObject({ amount: z.number().finite(), currency: z.enum(["PEN", "USD"]) });
const deliveryPayment = z.enum(["prepaid", "at_destination"]);
const extraFee = z.strictObject({ name: z.string().trim().min(1).max(40),
  amount: money.extend({ amount: z.number().finite().positive().max(9999999999999.99).multipleOf(0.01) }), payment: deliveryPayment });
const district = z.strictObject({ country: z.literal("PE"), districtCode: z.string().regex(/^\d{6}$/), district: z.string().trim().min(1).max(120),
  province: z.string().trim().min(1).max(120), department: z.string().trim().min(1).max(120) });
const optionFields = { name: z.string().trim().min(1).max(120), enabled: z.boolean(), price: money.nullable(), deliveryPayment, extraFee: extraFee.nullable() };
const option = z.discriminatedUnion("method", [
  z.strictObject({ id: z.uuid(), method: z.literal("home"), ...optionFields }),
  z.strictObject({ id: z.uuid(), method: z.literal("agency"), ...optionFields, agencyIds: z.array(z.uuid()) }),
]);
const zone = z.strictObject({ id: z.uuid(), name: z.string().min(1).max(120), enabled: z.boolean(),
  departmentCodes: z.array(z.string().regex(/^\d{2}$/)), provinceCodes: z.array(z.string().regex(/^\d{4}$/)),
  districtCodes: z.array(z.string().regex(/^\d{6}$/)), options: z.array(option) });

export const releasedDeliveryZonesSchema = z.object({
  home: z.strictObject({ enabled: z.boolean() }), agency: z.strictObject({ enabled: z.boolean() }),
  version: z.number().int().min(0).max(2147483647), currency: z.enum(["PEN", "USD"]), zones: z.array(zone),
  agencies: z.array(z.strictObject({ id: z.uuid(), courierId: z.uuid(), name: z.string().trim().min(1).max(120),
    address: z.string().trim().min(1).max(500), location: district, enabled: z.boolean() })),
});

const ratePrice = money.extend({ amount: z.number().finite().min(0).max(9999999999999.99).multipleOf(0.01) });
const rateFields = { id: z.uuid(), optionId: z.uuid(), name: z.string().trim().min(1).max(120), zoneName: z.string().trim().min(1).max(120),
  price: ratePrice.nullable(), deliveryPayment, extraFee: extraFee.nullable(), zoneId: z.uuid().optional() };
const quotedAgency = z.strictObject({ id: z.uuid(), name: z.string().trim().min(1).max(120), address: z.string().trim().min(1).max(500), location: district,
  courier: z.strictObject({ id: z.uuid(), name: z.string().trim().min(1).max(120) }) });

export const releasedQuotationResponseSchema = z.strictObject({
  id: z.uuid(), createdAt: z.iso.datetime(),
  destination: z.strictObject({ country: z.literal("PE"), districtCode: z.string().regex(/^\d{6}$/),
    address: z.string().min(1).max(500).nullable(), instructions: z.string().min(1).max(1000).nullable() }),
  rates: z.array(z.discriminatedUnion("method", [
    z.strictObject({ ...rateFields, method: z.literal("home") }),
    z.strictObject({ ...rateFields, method: z.literal("agency"), agencies: z.array(quotedAgency).min(1) }),
  ])),
});
