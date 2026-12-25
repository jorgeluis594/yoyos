import { z } from "zod";
import { currencies } from "@shared/money";
import { moneySchema } from "@shared/contracts/money";
import { dispatchPlanSchema } from "@shared/contracts/delivery-dispatch";
import { peruDeliveryDistrictSchema, peruDepartmentCodeSchema, peruProvinceCodeSchema, peruDistrictCodeSchema } from "@shared/contracts/peru-location";

export const pickupPointSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  address: z.string().trim().min(1).max(500),
  instructions: z.string().trim().min(1).max(1000).nullable(),
});
export const storeDeliverySettingsSchema = z.discriminatedUnion("enabled", [
  z.strictObject({ enabled: z.literal(false), pickupPoint: pickupPointSchema.nullable() }),
  z.strictObject({ enabled: z.literal(true), pickupPoint: pickupPointSchema }),
]);
export const courierCatalogSchema = z.strictObject({
  couriers: z.array(z.strictObject({ id: z.uuid(), code: z.string().min(1).max(40), name: z.string().trim().min(1).max(120) })),
});
export type CourierCatalogResponse = z.infer<typeof courierCatalogSchema>;
export const companyCourierSchema = z.strictObject({
  id: z.uuid(), courierId: z.uuid(), name: z.string().trim().min(1).max(120), enabled: z.boolean(),
});
export const deliverySettingsSchema = z.strictObject({
  version: z.number().int().min(0).max(2147483647),
  agency: z.strictObject({ enabled: z.boolean() }),
  couriers: z.array(companyCourierSchema),
  home: z.strictObject({ enabled: z.boolean() }),
  store: storeDeliverySettingsSchema,
}).refine(value => new Set(value.couriers.map(courier => courier.id)).size === value.couriers.length
  && new Set(value.couriers.map(courier => courier.courierId)).size === value.couriers.length);
export type DeliverySettingsResponse = z.infer<typeof deliverySettingsSchema>;
export const saveDeliverySettingsSchema = z.strictObject({
  agency: z.strictObject({ enabled: z.boolean() }),
  expectedVersion: z.number().int().min(0).max(2147483646),
  home: z.strictObject({ enabled: z.boolean() }),
  store: storeDeliverySettingsSchema,
  couriers: z.unknown().optional(), // shortcut: accepted and ignored for mobile builds before 2026-10-15; remove once they're gone
}).transform(({ couriers: _ignored, ...input }) => input);
export type SaveDeliverySettingsRequest = z.infer<typeof saveDeliverySettingsSchema>;
export const deliverySettingsApiErrorSchema = z.strictObject({
  code: z.enum(["INVALID_INPUT", "UNSUPPORTED_MEDIA_TYPE", "PAYLOAD_TOO_LARGE", "INVALID_DELIVERY_SETTINGS",
    "DELIVERY_SETTINGS_CONFLICT", "SERVICE_UNAVAILABLE", "INTERNAL_ERROR"]),
  error: z.string(),
  issues: z.array(z.strictObject({ field: z.string(), reason: z.string() })).optional(),
});

export const catalogAgencySchema = z.strictObject({
  id: z.uuid(), courierId: z.uuid(), name: z.string().trim().min(1).max(120),
  address: z.string().trim().min(1).max(500), location: peruDeliveryDistrictSchema, enabled: z.boolean(),
});
export const agencyCatalogRequestSchema = z.strictObject({ courierId: z.uuid() });
export const agencyCatalogSchema = z.strictObject({ agencies: z.array(catalogAgencySchema) });
export type CatalogAgencyContract = z.infer<typeof catalogAgencySchema>;
export type AgencyCatalogResponse = z.infer<typeof agencyCatalogSchema>;

export const deliveryPaymentSchema = z.enum(["prepaid", "at_destination"]);
export const deliveryExtraFeeSchema = z.strictObject({
  name: z.string().trim().min(1).max(40),
  amount: moneySchema.extend({ amount: z.number().finite().positive().max(9999999999999.99).multipleOf(0.01) }),
  payment: deliveryPaymentSchema,
});
const optionFields = { name: z.string().trim().min(1).max(120), enabled: z.boolean(), price: moneySchema.nullable(), deliveryPayment: deliveryPaymentSchema, extraFee: deliveryExtraFeeSchema.nullable() };
export const deliveryOptionSchema = z.discriminatedUnion("method", [
  z.strictObject({ id: z.uuid(), method: z.literal("home"), ...optionFields }),
  z.strictObject({ id: z.uuid(), method: z.literal("agency"), ...optionFields, agencyIds: z.array(z.uuid()) }),
]);
export const deliveryZoneSchema = z.strictObject({
  id: z.uuid(), name: z.string().min(1).max(120), enabled: z.boolean(),
  departmentCodes: z.array(peruDepartmentCodeSchema), provinceCodes: z.array(peruProvinceCodeSchema),
  districtCodes: z.array(peruDistrictCodeSchema), options: z.array(deliveryOptionSchema),
}).refine(zone => zone.departmentCodes.length + zone.provinceCodes.length + zone.districtCodes.length > 0);
export const deliveryZonesSchema = z.object({ // not strict at the root: older mobile builds must ignore fields added later
  home: z.strictObject({ enabled: z.boolean() }), agency: z.strictObject({ enabled: z.boolean() }),
  version: z.number().int().min(0).max(2147483647), currency: z.enum(currencies), zones: z.array(deliveryZoneSchema),
  agencies: z.array(catalogAgencySchema), // referenced by the options' agencyIds, including disabled ones; `enabled` means usable: the catalog agency and its catalog courier are enabled
});
const optionInputFields = { name: z.string(), enabled: z.boolean(), price: moneySchema.nullable(), deliveryPayment: deliveryPaymentSchema, extraFee: deliveryExtraFeeSchema.nullable() };
const homeOptionInput = { method: z.literal("home"), ...optionInputFields };
const agencyOptionInput = { method: z.literal("agency"), ...optionInputFields, agencyIds: z.array(z.uuid()) };
export const deliveryOptionInputSchema = z.union([
  z.strictObject({ kind: z.literal("new"), ...homeOptionInput }),
  z.strictObject({ kind: z.literal("new"), ...agencyOptionInput }),
  z.strictObject({ kind: z.literal("existing"), id: z.uuid(), ...homeOptionInput }),
  z.strictObject({ kind: z.literal("existing"), id: z.uuid(), ...agencyOptionInput }),
]);
const zoneInputFields = { name: z.string(), enabled: z.boolean(),
  departmentCodes: z.array(peruDepartmentCodeSchema).default([]), provinceCodes: z.array(peruProvinceCodeSchema).default([]), districtCodes: z.array(peruDistrictCodeSchema), options: z.array(deliveryOptionInputSchema) };
export const deliveryZoneInputSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("new"), ...zoneInputFields }),
  z.strictObject({ kind: z.literal("existing"), id: z.uuid(), ...zoneInputFields }),
]);
export const saveDeliveryZonesSchema = z.strictObject({
  expectedVersion: z.number().int().min(0).max(2147483646), zones: z.array(deliveryZoneInputSchema),
});
export type DeliveryOptionContract = z.infer<typeof deliveryOptionSchema>;
export type DeliveryOptionInputContract = z.infer<typeof deliveryOptionInputSchema>;
export type DeliveryZonesResponse = z.infer<typeof deliveryZonesSchema>;
export type SaveDeliveryZonesRequest = z.input<typeof saveDeliveryZonesSchema>;
export const deliveryZonesApiErrorSchema = z.strictObject({
  code: z.enum(["INVALID_INPUT", "UNSUPPORTED_MEDIA_TYPE", "PAYLOAD_TOO_LARGE", "INVALID_DELIVERY_ZONE", "INVALID_DELIVERY_OPTION", "INVALID_DELIVERY_SETTINGS",
    "DELIVERY_SETTINGS_CONFLICT", "UNSUPPORTED_COUNTRY", "SERVICE_UNAVAILABLE", "INTERNAL_ERROR"]),
  error: z.string(), currentVersion: z.number().int().min(0).max(2147483647).optional(),
  reason: z.enum(["stale_version", "concurrent_creation"]).optional(),
  field: z.enum(["id", "name", "enabled", "departmentCodes", "provinceCodes", "districtCodes", "zones", "options", "method", "price", "deliveryPayment", "extraFee", "agencyIds"]).optional(),
  index: z.number().int().nonnegative().safe().optional(),
  optionIndex: z.number().int().nonnegative().safe().optional(),
});

/** The contracts of current clients, which save one zone or one option. Agencies are never sent: an agency option names its courier. */
export const courierChoiceSchema = z.strictObject({
  id: z.uuid(), name: z.string().trim().min(1).max(120),
  /** Active with at least one active agency. */
  selectable: z.boolean(), departmentCodes: z.array(peruDepartmentCodeSchema),
});
const savedOptionFields = { id: z.uuid(), ...optionFields, dispatch: dispatchPlanSchema.nullable() };
export const zoneOptionSchema = z.discriminatedUnion("method", [
  z.strictObject({ method: z.literal("home"), ...savedOptionFields }),
  /** `courierId` is null only for an option left without one, which is not offered. */
  z.strictObject({ method: z.literal("agency"), ...savedOptionFields, courierId: z.uuid().nullable() }),
]);
export const zoneWithOptionsSchema = z.strictObject({
  id: z.uuid(), name: z.string().min(1).max(120), enabled: z.boolean(),
  departmentCodes: z.array(peruDepartmentCodeSchema), provinceCodes: z.array(peruProvinceCodeSchema),
  districtCodes: z.array(peruDistrictCodeSchema), options: z.array(zoneOptionSchema),
});
export const deliveryOptionsSchema = z.object({ // not strict at the root: installed apps must ignore fields added later
  version: z.number().int().min(0).max(2147483647), currency: z.enum(currencies),
  home: z.strictObject({ enabled: z.boolean() }), agency: z.strictObject({ enabled: z.boolean() }),
  zones: z.array(zoneWithOptionsSchema), couriers: z.array(courierChoiceSchema),
});
const expectedVersionSchema = z.number().int().min(0).max(2147483646);
/** `POST /zones` and `PUT /zones/:zoneId`. */
export const saveDeliveryZoneSchema = z.strictObject({
  expectedVersion: expectedVersionSchema, name: z.string(), enabled: z.boolean(),
  departmentCodes: z.array(peruDepartmentCodeSchema), provinceCodes: z.array(peruProvinceCodeSchema), districtCodes: z.array(peruDistrictCodeSchema),
});
/** `name` applies to a home option and `courierId` to an agency one, whose name core takes from the courier. */
const savedOptionInputFields = { expectedVersion: expectedVersionSchema, name: z.string().optional(), courierId: z.uuid().optional(), enabled: z.boolean(),
  price: moneySchema.nullable(), deliveryPayment: deliveryPaymentSchema, extraFee: deliveryExtraFeeSchema.nullable(), dispatch: dispatchPlanSchema.nullable() };
/** `PUT /options/:optionId`: the method of a saved option never changes. */
export const saveDeliveryOptionSchema = z.strictObject(savedOptionInputFields);
/** `POST /zones/:zoneId/options`. */
export const createDeliveryOptionSchema = z.strictObject({ method: z.enum(["home", "agency"]), ...savedOptionInputFields });
export const deliveryOptionsApiErrorSchema = z.strictObject({
  code: z.enum(["INVALID_INPUT", "UNSUPPORTED_MEDIA_TYPE", "PAYLOAD_TOO_LARGE", "ZONE_NOT_FOUND", "OPTION_NOT_FOUND", "INVALID_DELIVERY_ZONE",
    "INVALID_DELIVERY_OPTION", "INVALID_DELIVERY_SETTINGS", "DELIVERY_SETTINGS_CONFLICT", "UNSUPPORTED_COUNTRY", "SERVICE_UNAVAILABLE", "INTERNAL_ERROR"]),
  error: z.string(), currentVersion: z.number().int().min(0).max(2147483647).optional(),
  field: z.enum(["name", "enabled", "departmentCodes", "provinceCodes", "districtCodes", "courierId", "price", "deliveryPayment", "extraFee", "dispatch"]).optional(),
  reason: z.enum(["stale_version", "concurrent_creation", "required", "invalid", "name_taken", "courier_unavailable"]).optional(),
});
export type CourierChoiceContract = z.infer<typeof courierChoiceSchema>;
export type ZoneOptionContract = z.infer<typeof zoneOptionSchema>;
export type ZoneWithOptionsContract = z.infer<typeof zoneWithOptionsSchema>;
export type DeliveryOptionsResponse = z.infer<typeof deliveryOptionsSchema>;
export type SaveDeliveryZoneRequest = z.infer<typeof saveDeliveryZoneSchema>;
export type SaveDeliveryOptionRequest = z.infer<typeof saveDeliveryOptionSchema>;
export type CreateDeliveryOptionRequest = z.infer<typeof createDeliveryOptionSchema>;
export type DeliveryOptionsApiError = z.infer<typeof deliveryOptionsApiErrorSchema>;
