import { z } from "zod";
import { err, ok } from "@shared/functional";
import { areaIncludes, type AreaSelection, type DistrictCode, type Locations } from "@shared/locations";
import type { Currency, Money } from "@shared/money";
import type { Result } from "@shared/result";
import { parseDispatchPlan, type DispatchPlan } from "@shared/dispatch-days";
import { parseDeliveryPrice } from "@core/src/features/delivery-settings/domain/delivery-price";
import type { DeliveryAgency } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { CourierCatalogId } from "@core/src/features/delivery-settings/domain/delivery-settings";

export type DeliveryZoneId = string & { readonly __brand: "DeliveryZoneId" };
export type DeliveryOptionId = string & { readonly __brand: "DeliveryOptionId" };
export type DeliveryMethodWithRate = "home" | "agency";
export type DeliveryPayment = "prepaid" | "at_destination";
export type DeliveryExtraFee = Readonly<{ name: string; amount: Money; payment: DeliveryPayment }>;
type DeliveryOptionBase = Readonly<{ id: DeliveryOptionId; zoneId: DeliveryZoneId; name: string; enabled: boolean; price: Money | null; deliveryPayment: DeliveryPayment;
  extraFee: DeliveryExtraFee | null;
  /** The days it dispatches on and its transit time; null when the option has no dispatch days. */
  dispatch: DispatchPlan | null }>;
export type HomeDeliveryOption = DeliveryOptionBase & Readonly<{ method: "home" }>;
/** `courierId` is null only on an option left without courier, which parses but has nothing to ship with. */
export type AgencyDeliveryOption = DeliveryOptionBase & Readonly<{ method: "agency"; courierId: CourierCatalogId | null }>;
export type DeliveryOption = HomeDeliveryOption | AgencyDeliveryOption;
export type DeliveryZone = Readonly<{
  id: DeliveryZoneId;
  name: string;
  enabled: boolean;
  options: readonly DeliveryOption[];
}> & AreaSelection;
type OptionInputFields = Readonly<{ name: string; enabled: boolean; price: Money | null; deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null }>;
export type DeliveryOptionInput = (Readonly<{ kind: "new" }> | Readonly<{ kind: "existing"; id: string }>) & OptionInputFields
  & (Readonly<{ method: "home" }> | Readonly<{ method: "agency"; agencyIds: readonly string[] }>);
export type DeliveryZoneInput = (Readonly<{ kind: "new" }> | Readonly<{ kind: "existing"; id: string }>)
  & Readonly<{ name: string; enabled: boolean; departmentCodes?: readonly string[]; provinceCodes?: readonly string[];
    districtCodes: readonly string[]; options: readonly DeliveryOptionInput[] }>;
export type DeliveryZoneError = Readonly<{
  code: "INVALID_DELIVERY_ZONE" | "INVALID_DELIVERY_OPTION";
  message: string;
  field?: "id" | "name" | "enabled" | "departmentCodes" | "provinceCodes" | "districtCodes" | "zones" | "options" | "method" | "price" | "deliveryPayment" | "extraFee" | "agencyIds";
  index?: number;
  optionIndex?: number;
}>;

const zoneId = z.uuid().transform(value => value as DeliveryZoneId);
const optionId = z.uuid().transform(value => value as DeliveryOptionId);
const courierId = z.uuid().transform(value => value as CourierCatalogId).nullable().default(null);
const deliveryPayment = z.enum(["prepaid", "at_destination"]);
const optionFields = { name: z.string().trim().min(1).max(120), enabled: z.boolean(), price: z.unknown(), deliveryPayment, extraFee: z.unknown(), dispatch: z.unknown().optional() };
const optionSchema = z.discriminatedUnion("method", [
  z.strictObject({ id: optionId, zoneId, method: z.literal("home"), ...optionFields }),
  z.strictObject({ id: optionId, zoneId, method: z.literal("agency"), ...optionFields, courierId }),
]);
const zoneFields = {
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean(),
  departmentCodes: z.array(z.string()).default([]), provinceCodes: z.array(z.string()).default([]), districtCodes: z.array(z.string()),
};
const zoneSchema = z.strictObject({ id: zoneId, ...zoneFields, options: z.array(z.unknown()) });
const inputFields = { name: z.string(), enabled: z.boolean(), price: z.unknown(), deliveryPayment, extraFee: z.unknown() };
const optionInputSchema = z.union([
  z.strictObject({ kind: z.literal("new"), method: z.literal("home"), ...inputFields }),
  z.strictObject({ kind: z.literal("new"), method: z.literal("agency"), ...inputFields, agencyIds: z.array(z.string()) }),
  z.strictObject({ kind: z.literal("existing"), id: z.string(), method: z.literal("home"), ...inputFields }),
  z.strictObject({ kind: z.literal("existing"), id: z.string(), method: z.literal("agency"), ...inputFields, agencyIds: z.array(z.string()) }),
]);
const zoneInputFields = { name: z.string(), enabled: z.boolean(), departmentCodes: z.array(z.string()).default([]),
  provinceCodes: z.array(z.string()).default([]), districtCodes: z.array(z.string()), options: z.array(optionInputSchema) };
const inputSchema = z.array(z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("new"), ...zoneInputFields }),
  z.strictObject({ kind: z.literal("existing"), id: z.string(), ...zoneInputFields }),
]));

const extraFeeSchema = z.strictObject({ name: z.string().trim().min(1).max(40), amount: z.unknown(), payment: deliveryPayment });

/** A fee is complete or absent: a name of 1 to 40 characters, a positive amount in the business currency and its own payment agreement. */
export function parseDeliveryExtraFee(input: unknown, currency: Currency): Result<DeliveryExtraFee | null, DeliveryZoneError> {
  if (input === null) return ok(null);
  const invalid = () => err<DeliveryZoneError>({ code: "INVALID_DELIVERY_OPTION", field: "extraFee", message: "An extra fee requires a name, a positive amount and a payment agreement" });
  const parsed = extraFeeSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const amount = parseDeliveryPrice(parsed.data.amount, currency);
  return amount.success && amount.data.amount > 0 ? ok({ name: parsed.data.name, amount: amount.data, payment: parsed.data.payment }) : invalid();
}

export function parseDeliveryZone(value: unknown, currency: Currency, locations: Locations): Result<DeliveryZone, DeliveryZoneError> {
  const parsed = zoneSchema.safeParse(value);
  if (!parsed.success) {
    const field = (["id", "name", "enabled", "departmentCodes", "provinceCodes", "districtCodes"] as const).find(field => field === parsed.error.issues[0].path[0]);
    return err({ code: "INVALID_DELIVERY_ZONE", field, message: "A zone requires an identity, name and departments, provinces or districts" });
  }
  const area = locations.parseAreaSelection(parsed.data);
  if (!area.success) return err({ code: "INVALID_DELIVERY_ZONE", field: area.error.field, message: area.error.message });
  const options: DeliveryOption[] = [];
  for (const [optionIndex, raw] of parsed.data.options.entries()) {
    const option = optionSchema.safeParse(typeof raw === "object" && raw !== null ? { ...raw, zoneId: parsed.data.id } : raw);
    if (!option.success) return err({ code: "INVALID_DELIVERY_OPTION", optionIndex, message: "An option requires an identity, method and name" });
    // «No price» is only valid when the courier charges the receiver: a prepaid option needs its price.
    const price = option.data.price === null && option.data.deliveryPayment === "at_destination"
      ? ok(null) : parseDeliveryPrice(option.data.price, currency);
    if (!price.success) return err({ code: "INVALID_DELIVERY_OPTION", field: "price", optionIndex, message: price.error.message });
    const extraFee = parseDeliveryExtraFee(option.data.extraFee, currency);
    if (!extraFee.success) return err({ ...extraFee.error, optionIndex });
    const dispatch = option.data.dispatch == null ? ok(null) : parseDispatchPlan(option.data.dispatch);
    if (!dispatch.success) return err({ code: "INVALID_DELIVERY_OPTION", optionIndex, message: dispatch.error.message });
    options.push({ ...option.data, price: price.data, extraFee: extraFee.data, dispatch: dispatch.data });
  }
  return ok({ ...parsed.data, ...area.data, options });
}

export type PrepareDeliveryZonesContext = Readonly<{
  current: readonly DeliveryZone[]; agencies: readonly DeliveryAgency[]; currency: Currency; locations: Locations;
  generateZoneId: () => string; generateOptionId: () => string;
}>;

function invalidInput(issuePath: readonly PropertyKey[]): DeliveryZoneError {
  const index = typeof issuePath[0] === "number" ? issuePath[0] : undefined;
  if (issuePath[1] !== "options") {
    const field = (["id", "name", "enabled", "departmentCodes", "provinceCodes", "districtCodes"] as const).find(field => field === issuePath[1]);
    return { code: "INVALID_DELIVERY_ZONE", message: "Invalid delivery zones", field, index };
  }
  const optionIndex = typeof issuePath[2] === "number" ? issuePath[2] : undefined;
  const field = (["id", "name", "enabled", "price", "deliveryPayment", "extraFee", "method", "agencyIds"] as const).find(field => field === issuePath[3]);
  return { code: "INVALID_DELIVERY_OPTION", message: "Invalid delivery option", field, index, optionIndex };
}

export function prepareDeliveryZones(input: readonly DeliveryZoneInput[], context: PrepareDeliveryZonesContext): Result<readonly DeliveryZone[], DeliveryZoneError> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return err(invalidInput(parsed.error.issues[0].path));
  const currentOptions = new Map(context.current.flatMap(zone => zone.options.map(option => [option.id as string, option] as const)));
  const zoneIds = new Set<string>();
  const optionIds = new Set<string>();
  for (const [index, zone] of parsed.data.entries()) {
    if (zone.kind === "existing") {
      if (!context.current.some(value => value.id === zone.id) || zoneIds.has(zone.id))
        return err({ code: "INVALID_DELIVERY_ZONE", field: "id", index, message: "Zone identity does not match the current configuration" });
      zoneIds.add(zone.id);
    }
    for (const [optionIndex, option] of zone.options.entries()) {
      if (option.kind === "new") continue;
      if (!currentOptions.has(option.id) || optionIds.has(option.id))
        return err({ code: "INVALID_DELIVERY_OPTION", field: "id", index, optionIndex, message: "Option identity does not match the current configuration" });
      optionIds.add(option.id);
    }
  }
  if (context.current.some(zone => !zoneIds.has(zone.id)))
    return err({ code: "INVALID_DELIVERY_ZONE", field: "zones", message: "Existing zones must be retained; disable a zone instead" });
  if ([...currentOptions.keys()].some(id => !optionIds.has(id)))
    return err({ code: "INVALID_DELIVERY_OPTION", field: "options", message: "Existing options must be retained; disable an option instead" });
  const agencies = new Map(context.agencies.map(agency => [agency.id as string, agency]));
  const seenZones = new Set<string>();
  const seenOptions = new Set<string>();
  const zones: DeliveryZone[] = [];
  for (const [index, zone] of parsed.data.entries()) {
    const id = zone.kind === "existing" ? zone.id : context.generateZoneId();
    const options = zone.options.map(option => {
      const stored = option.kind === "existing" ? currentOptions.get(option.id) : undefined;
      // This save never writes days, so they stay as stored. The agencies sent only tell the courier; with none it stays.
      const storedCourier = stored?.method === "agency" ? stored.courierId : null;
      return { id: option.kind === "existing" ? option.id : context.generateOptionId(), zoneId: id,
        method: option.method, name: option.name, enabled: option.enabled, price: option.price, deliveryPayment: option.deliveryPayment,
        extraFee: option.extraFee, dispatch: stored?.dispatch ?? null,
        ...(option.method === "agency" ? { courierId: agencies.get(option.agencyIds[0])?.courierId ?? storedCourier } : {}) };
    });
    const result = parseDeliveryZone({ id, name: zone.name, enabled: zone.enabled, departmentCodes: zone.departmentCodes,
      provinceCodes: zone.provinceCodes, districtCodes: zone.districtCodes, options }, context.currency, context.locations);
    if (!result.success) return err({ ...result.error, index });
    if (seenZones.has(result.data.id)) return err({ code: "INVALID_DELIVERY_ZONE", field: "id", index, message: "Zone identities must be unique" });
    seenZones.add(result.data.id);
    const names = new Set<string>();
    for (const [optionIndex, option] of result.data.options.entries()) {
      const original = zone.options[optionIndex];
      const stored = original.kind === "existing" ? currentOptions.get(original.id) : undefined;
      if (stored && (stored.zoneId !== result.data.id || stored.method !== option.method))
        return err({ code: "INVALID_DELIVERY_OPTION", field: stored.zoneId !== result.data.id ? "id" : "method", index, optionIndex, message: "An existing option cannot change its zone or method" });
      if (seenOptions.has(option.id)) return err({ code: "INVALID_DELIVERY_OPTION", field: "id", index, optionIndex, message: "Option identities must be unique" });
      seenOptions.add(option.id);
      const key = option.name.toLowerCase();
      if (names.has(key)) return err({ code: "INVALID_DELIVERY_OPTION", field: "name", index, optionIndex, message: "Option names must be unique within a zone" });
      names.add(key);
      if (option.method !== "agency" || original.method !== "agency") continue;
      const refused = (message: string) => err<DeliveryZoneError>({ code: "INVALID_DELIVERY_OPTION", field: "agencyIds", index, optionIndex, message });
      const couriersOf = new Set(original.agencyIds.map(id => agencies.get(id)?.courierId));
      if (couriersOf.has(undefined) || new Set(original.agencyIds).size !== original.agencyIds.length) return refused("An option's agencies must exist once each");
      if (couriersOf.size > 1) return refused("An option's agencies must belong to a single courier");
      if (!stored && original.agencyIds.length === 0) return refused("A new agency option requires agencies");
      const alreadyOn = stored?.enabled === true;
      if (option.enabled && option.courierId === null && !alreadyOn) return refused("An option without courier cannot be turned on");
    }
    zones.push(result.data);
  }
  return ok(zones);
}

export function zoneCoversDistrict(zone: DeliveryZone, districtCode: DistrictCode, locations: Locations): boolean {
  const district = locations.getDistrict(districtCode);
  return district !== null && areaIncludes(zone, district);
}
