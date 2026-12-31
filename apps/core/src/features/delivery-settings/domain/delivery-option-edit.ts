import { err, ok } from "@shared/functional";
import { parseDispatchPlan, type DispatchPlan } from "@shared/dispatch-days";
import type { Currency, Money } from "@shared/money";
import type { AreaSelection, Locations } from "@shared/locations";
import type { Result } from "@shared/result";
import { parseDeliveryPrice } from "@core/src/features/delivery-settings/domain/delivery-price";
import { parseDeliveryExtraFee, type DeliveryExtraFee, type DeliveryMethodWithRate, type DeliveryOption, type DeliveryOptionId, type DeliveryPayment,
  type DeliveryZone, type DeliveryZoneId } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { CourierCatalogId } from "@core/src/features/delivery-settings/domain/delivery-settings";

/** A catalog courier an option can name. `selectable` means active with at least one active agency. */
export type CourierChoice = Readonly<{ id: CourierCatalogId; name: string; selectable: boolean; departmentCodes: readonly string[] }>;

export type ZoneIdentity = Readonly<{ kind: "new" }> | Readonly<{ kind: "existing"; id: string }>;
export type ZoneEdit = Readonly<{ zone: ZoneIdentity; name: string; enabled: boolean;
  departmentCodes: readonly string[]; provinceCodes: readonly string[]; districtCodes: readonly string[] }>;
export type OptionIdentity = Readonly<{ kind: "new"; zoneId: string; method: DeliveryMethodWithRate }> | Readonly<{ kind: "existing"; id: string }>;
/** `name` applies to a home option and `courierId` to an agency one; the stored method decides. */
export type OptionEdit = Readonly<{ option: OptionIdentity; name?: string; courierId?: string; enabled: boolean; price: Money | null;
  deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null; dispatch: Readonly<{ weekdays: readonly number[]; transitDays: number }> | null }>;

/** The zone's own data, without its options: saving a zone never writes them. */
export type ZoneWrite = Readonly<{ id: DeliveryZoneId; name: string; enabled: boolean }> & AreaSelection;
/** The one option a save writes. */
export type OptionWrite = Readonly<{ id: DeliveryOptionId; zoneId: DeliveryZoneId; method: DeliveryMethodWithRate; name: string; enabled: boolean;
  price: Money | null; deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null; dispatch: DispatchPlan | null; courierId: CourierCatalogId | null }>;

export type ZoneField = "name" | "departmentCodes" | "provinceCodes" | "districtCodes";
export type OptionField = "name" | "courierId" | "price" | "extraFee" | "dispatch";
export type FieldReason = "required" | "invalid" | "name_taken" | "courier_unavailable";
export type DeliveryEditError =
  | Readonly<{ code: "ZONE_NOT_FOUND" | "OPTION_NOT_FOUND"; message: string }>
  | Readonly<{ code: "INVALID_DELIVERY_ZONE"; message: string; field: ZoneField; reason: FieldReason }>
  | Readonly<{ code: "INVALID_DELIVERY_OPTION"; message: string; field: OptionField; reason: FieldReason }>;

const invalidZone = (field: ZoneField, reason: FieldReason) => err<DeliveryEditError>({ code: "INVALID_DELIVERY_ZONE", field, reason, message: `Invalid zone ${field}: ${reason}` });
const invalidOption = (field: OptionField, reason: FieldReason) => err<DeliveryEditError>({ code: "INVALID_DELIVERY_OPTION", field, reason, message: `Invalid option ${field}: ${reason}` });

const maxNameLength = 120;

/** A trimmed name of 1 to 120 characters, or why it is not one. */
function nameOf(value: string | undefined): Readonly<{ name: string }> | Readonly<{ reason: FieldReason }> {
  const name = value?.trim() ?? "";
  if (name === "") return { reason: "required" };
  return name.length > maxNameLength ? { reason: "invalid" } : { name };
}

export function prepareZone(edit: ZoneEdit, zones: readonly DeliveryZone[], generateId: () => string, locations: Locations): Result<ZoneWrite, DeliveryEditError> {
  const id = edit.zone.kind === "existing" ? edit.zone.id : null;
  if (id !== null && !zones.some(zone => zone.id === id)) return err({ code: "ZONE_NOT_FOUND", message: "Zone not found" });
  const name = nameOf(edit.name);
  if ("reason" in name) return invalidZone("name", name.reason);
  const area = locations.parseAreaSelection(edit);
  if (!area.success) return invalidZone(area.error.field, area.error.reason === "empty" ? "required" : "invalid");
  return ok({ id: (id ?? generateId()) as DeliveryZoneId, name: name.name, enabled: edit.enabled, ...area.data });
}

/** The option a save edits and the zone it belongs to. A new option has no stored one. */
export function findEditedOption(identity: OptionIdentity, zones: readonly DeliveryZone[]):
  Result<Readonly<{ zone: DeliveryZone; stored: DeliveryOption | null; method: DeliveryMethodWithRate }>, DeliveryEditError> {
  if (identity.kind === "new") {
    const zone = zones.find(entry => entry.id === identity.zoneId);
    return zone ? ok({ zone, stored: null, method: identity.method }) : err({ code: "ZONE_NOT_FOUND", message: "Zone not found" });
  }
  for (const zone of zones) {
    const stored = zone.options.find(option => option.id === identity.id);
    if (stored) return ok({ zone, stored, method: stored.method });
  }
  return err({ code: "OPTION_NOT_FOUND", message: "Option not found" });
}

/**
 * The courier an agency option ships with and the name it takes from it. An unchanged courier is not validated again, so an option whose courier
 * lost its agencies can still be edited; only an option without courier cannot be turned on.
 */
function agencyCourier(edit: OptionEdit, stored: DeliveryOption | null, courier: CourierChoice | null):
  Result<Readonly<{ courierId: CourierCatalogId | null; name: string }>, DeliveryEditError> {
  const storedCourierId = stored?.method === "agency" ? stored.courierId : null;
  if (edit.courierId !== undefined && edit.courierId !== storedCourierId) {
    if (!courier?.selectable || courier.id !== edit.courierId) return invalidOption("courierId", "courier_unavailable");
    return ok({ courierId: courier.id, name: courier.name });
  }
  // A new option always names its courier; a saved one may stay without it while it is off.
  if (!stored || (storedCourierId === null && edit.enabled)) return invalidOption("courierId", "required");
  return ok({ courierId: storedCourierId, name: stored.name });
}

/** Weekdays are stored sorted and unique: a row otherwise would make the whole configuration unreadable. */
function dispatchOf(input: OptionEdit["dispatch"]): Result<DispatchPlan | null, DeliveryEditError> {
  if (input === null) return ok(null);
  const plan = parseDispatchPlan({ weekdays: [...new Set(input.weekdays)].sort((a, b) => a - b), transitDays: input.transitDays });
  return plan.success ? plan : invalidOption("dispatch", "invalid");
}

export type PrepareOptionContext = Readonly<{
  zones: readonly DeliveryZone[]; currency: Currency;
  /** The courier the edit names, or null when it names none or it is not in the catalog. */
  courier: CourierChoice | null;
  generateId: () => string;
}>;

export function prepareOption(edit: OptionEdit, context: PrepareOptionContext): Result<OptionWrite, DeliveryEditError> {
  const found = findEditedOption(edit.option, context.zones);
  if (!found.success) return found;
  const { zone, stored, method } = found.data;
  let identity: Readonly<{ courierId: CourierCatalogId | null; name: string }>;
  if (method === "agency") {
    const agency = agencyCourier(edit, stored, context.courier);
    if (!agency.success) return agency;
    identity = agency.data;
  } else {
    const name = nameOf(edit.name);
    if ("reason" in name) return invalidOption("name", name.reason);
    identity = { courierId: null, name: name.name };
  }
  const taken = zone.options.some(option => option.id !== stored?.id && option.name.toLowerCase() === identity.name.toLowerCase());
  if (taken) return invalidOption("name", "name_taken");
  // «No price» is only valid when the courier charges the receiver: a prepaid option needs its price.
  if (edit.price === null && edit.deliveryPayment === "prepaid") return invalidOption("price", "required");
  const price = edit.price === null ? ok(null) : parseDeliveryPrice(edit.price, context.currency);
  if (!price.success) return invalidOption("price", "invalid");
  const extraFee = parseDeliveryExtraFee(edit.extraFee, context.currency);
  if (!extraFee.success) return invalidOption("extraFee", "invalid");
  const dispatch = dispatchOf(edit.dispatch);
  if (!dispatch.success) return dispatch;
  return ok({ id: (stored?.id ?? context.generateId()) as DeliveryOptionId, zoneId: zone.id, method, enabled: edit.enabled, ...identity,
    price: price.data, deliveryPayment: edit.deliveryPayment, extraFee: extraFee.data, dispatch: dispatch.data });
}
