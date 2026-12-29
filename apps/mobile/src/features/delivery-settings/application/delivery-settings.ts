import type { DispatchWeekday, TransitDays } from "@shared/dispatch-days";
import type { CreateDeliveryOptionRequest, DeliveryOptionsApiError, DeliveryOptionsResponse, DeliverySettingsResponse, SaveDeliveryOptionRequest,
  SaveDeliverySettingsRequest, SaveDeliveryZoneRequest, ZoneOptionContract, ZoneWithOptionsContract } from "@shared/contracts/delivery-settings";
import { courierCoverage } from "@shared/delivery-coverage";
import type { AreaSelection, Locations } from "@shared/locations";
import type { TransportError } from "@mobile/shared/application/transport-error";

export type DeliverySettingsError = Readonly<{
  code: TransportError["code"] | DeliveryOptionsApiError["code"];
  message: string;
  currentVersion?: number;
  field?: DeliveryOptionsApiError["field"];
  reason?: DeliveryOptionsApiError["reason"];
}>;
export type Confirmed = Pick<DeliverySettingsResponse, "version" | "home" | "agency" | "store">;
type Store = SaveDeliverySettingsRequest["store"];
export type PickupField = "name" | "address" | "instructions";
export type PickupDraft = Readonly<Record<PickupField, string>>;
export type SettingsChange = Readonly<{ method: "home" | "agency"; enabled: boolean }> | Readonly<{ method: "store"; store: Store }>;

/** The confirmed settings with exactly one change applied: the server replaces the whole settings, guarded by the version. */
export function settingsRequest(confirmed: Confirmed, change: SettingsChange): SaveDeliverySettingsRequest {
  const request = { expectedVersion: confirmed.version, home: confirmed.home, agency: confirmed.agency, store: confirmed.store };
  return change.method === "store" ? { ...request, store: change.store } : { ...request, [change.method]: { enabled: change.enabled } };
}

export const pickupOf = (point: Confirmed["store"]["pickupPoint"]): PickupDraft =>
  ({ name: point?.name ?? "", address: point?.address ?? "", instructions: point?.instructions ?? "" });

/** The store setting the pickup fields save, or the required fields still empty. */
export function pickupStore(draft: PickupDraft, enabled: boolean): Readonly<{ store: Store } | { missing: readonly ("name" | "address")[] }> {
  const point = { name: draft.name.trim(), address: draft.address.trim(), instructions: draft.instructions.trim() || null };
  if (!point.name || !point.address) return { missing: (["name", "address"] as const).filter(field => !point[field]) };
  return { store: { enabled, pickupPoint: point } };
}

/** The answer never arrived or cannot be trusted: the change may or may not be saved. */
export const saveIsInDoubt = (error: DeliverySettingsError) =>
  ["NETWORK_ERROR", "SERVER_ERROR", "INVALID_RESPONSE", "SERVICE_UNAVAILABLE", "RATE_LIMITED", "OPERATION_CANCELLED", "API_ERROR"].includes(error.code);

/** A method that is on and covers no place cannot be quoted. */
export function coverageWarnings(options: Pick<DeliveryOptionsResponse, "zones" | "couriers">, switches: Readonly<{ home: boolean; agency: boolean }>, locations: Locations) {
  const coverage = courierCoverage({ zones: options.zones, couriers: options.couriers.filter(courier => courier.selectable) }, locations);
  return { home: switches.home && coverage.home === null, agency: switches.agency && coverage.agency === null };
}

/** An agency option whose courier cannot be shipped with: nothing of it is offered. */
export const lacksAgencies = (option: ZoneOptionContract, couriers: DeliveryOptionsResponse["couriers"]) =>
  option.method === "agency" && option.courierId !== null && !couriers.some(courier => courier.id === option.courierId && courier.selectable);

export type OptionDraft = Readonly<{ method: "home" | "agency"; name: string; courierId: string | null; amount: string; paidAtDestination: boolean;
  weekdays: readonly DispatchWeekday[]; transitDays: TransitDays; feeName: string; feeAmount: string; feePaidAtDestination: boolean; enabled: boolean }>;
export type OptionErrors = Readonly<Partial<Record<"name" | "courierId" | "price" | "extraFee" | "dispatch",
  "nameRequired" | "nameTaken" | "courierRequired" | "noAgencies" | "priceRequired" | "amountInvalid" | "feeIncomplete">>>;
/** What a save of one option sends, without the version it edits: `method` only travels in a new one. */
export type OptionInput = Omit<SaveDeliveryOptionRequest, "expectedVersion">;

export const weekdays: readonly DispatchWeekday[] = [1, 2, 3, 4, 5, 6, 7];

/** A new option dispatches Monday to Friday with one day of transit; it takes the only courier there is. */
export function newOptionDraft(couriers: DeliveryOptionsResponse["couriers"]): OptionDraft {
  const selectable = couriers.filter(courier => courier.selectable);
  return { method: "home", name: "", courierId: selectable.length === 1 ? selectable[0]!.id : null, amount: "", paidAtDestination: false,
    weekdays: [1, 2, 3, 4, 5], transitDays: 1, feeName: "", feeAmount: "", feePaidAtDestination: false, enabled: true };
}

export function optionDraft(option: ZoneOptionContract): OptionDraft {
  return { method: option.method, name: option.name, courierId: option.method === "agency" ? option.courierId : null,
    amount: option.price === null ? "" : String(option.price.amount), paidAtDestination: option.deliveryPayment === "at_destination",
    weekdays: option.dispatch?.weekdays ?? [], transitDays: option.dispatch?.transitDays ?? 1,
    feeName: option.extraFee?.name ?? "", feeAmount: option.extraFee ? String(option.extraFee.amount.amount) : "",
    feePaidAtDestination: option.extraFee?.payment === "at_destination", enabled: option.enabled };
}

const amountOf = (text: string): number | null => {
  const value = Number(text.trim().replace(",", "."));
  return /^\d+(?:[.,]\d{1,2})?$/.test(text.trim()) && value <= 9999999999999.99 ? value : null;
};

/** The rules core applies, checked before sending so each error shows next to its field. `saved` is null for a new option. */
export function optionInput(draft: OptionDraft, context: Readonly<{ zone: ZoneWithOptionsContract; saved: ZoneOptionContract | null;
  couriers: DeliveryOptionsResponse["couriers"]; currency: DeliveryOptionsResponse["currency"] }>): Readonly<{ input: OptionInput } | { errors: OptionErrors }> {
  const { zone, saved, couriers, currency } = context;
  const errors: { -readonly [Field in keyof OptionErrors]: OptionErrors[Field] } = {};
  const taken = (name: string) => zone.options.some(option => option.id !== saved?.id && option.name.toLowerCase() === name.toLowerCase());
  const name = draft.name.trim();
  if (draft.method === "home") {
    if (!name) errors.name = "nameRequired";
    else if (taken(name)) errors.name = "nameTaken";
  } else {
    const savedCourierId = saved?.method === "agency" ? saved.courierId : null;
    const courier = couriers.find(value => value.id === draft.courierId);
    if (draft.courierId === null) { if (!saved || draft.enabled) errors.courierId = "courierRequired"; }
    else if (draft.courierId !== savedCourierId) {
      if (!courier?.selectable) errors.courierId = "noAgencies";
      else if (taken(courier.name)) errors.courierId = "nameTaken";
    }
  }
  const empty = draft.amount.trim() === "";
  const price = empty ? null : amountOf(draft.amount);
  if (empty && !draft.paidAtDestination) errors.price = "priceRequired";
  else if (!empty && price === null) errors.price = "amountInvalid";
  const feeName = draft.feeName.trim();
  const fee = draft.feeAmount.trim() === "" ? 0 : amountOf(draft.feeAmount);
  if (fee === null) errors.extraFee = "amountInvalid";
  else if ((feeName === "") !== (fee === 0)) errors.extraFee = "feeIncomplete";
  if (Object.keys(errors).length > 0) return { errors };
  return { input: {
    ...(draft.method === "home" ? { name } : draft.courierId === null ? {} : { courierId: draft.courierId }),
    enabled: draft.enabled, price: price === null ? null : { amount: price, currency },
    deliveryPayment: draft.paidAtDestination ? "at_destination" : "prepaid",
    extraFee: fee ? { name: feeName, amount: { amount: fee, currency }, payment: draft.feePaidAtDestination ? "at_destination" : "prepaid" } : null,
    dispatch: draft.weekdays.length === 0 ? null : { weekdays: [...draft.weekdays].sort((a, b) => a - b), transitDays: draft.transitDays },
  } };
}

export type CreateOptionInput = Omit<CreateDeliveryOptionRequest, "expectedVersion">;
export type ZoneDraft = Readonly<{ name: string; enabled: boolean; places: AreaSelection }>;
export type ZoneInput = Omit<SaveDeliveryZoneRequest, "expectedVersion">;
export type ZoneErrors = Readonly<{ name?: "nameRequired"; places?: "placesRequired" }>;

export function zoneDraft(zone: ZoneWithOptionsContract | null, locations: Locations): ZoneDraft {
  const places = zone ? locations.parseAreaSelection(zone) : null;
  return { name: zone?.name ?? "", enabled: zone?.enabled ?? true, places: places?.success ? places.data : { departmentCodes: [], provinceCodes: [], districtCodes: [] } };
}

export function zoneInput(draft: ZoneDraft): Readonly<{ input: ZoneInput } | { errors: ZoneErrors }> {
  const name = draft.name.trim();
  const empty = draft.places.departmentCodes.length + draft.places.provinceCodes.length + draft.places.districtCodes.length === 0;
  if (!name || empty) return { errors: { ...(name ? {} : { name: "nameRequired" }), ...(empty ? { places: "placesRequired" } : {}) } };
  return { input: { name, enabled: draft.enabled, departmentCodes: [...draft.places.departmentCodes], provinceCodes: [...draft.places.provinceCodes],
    districtCodes: [...draft.places.districtCodes] } };
}
