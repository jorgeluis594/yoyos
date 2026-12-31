import type { Locations } from "@shared/locations";
import { createDeliveryOptionSchema, deliveryOptionsApiErrorSchema, deliveryOptionsSchema, deliverySettingsApiErrorSchema, deliverySettingsSchema,
  saveDeliveryOptionSchema, saveDeliverySettingsSchema, saveDeliveryZoneSchema, type CreateDeliveryOptionRequest, type DeliveryOptionsResponse,
  type DeliverySettingsResponse, type SaveDeliveryOptionRequest, type SaveDeliverySettingsRequest, type SaveDeliveryZoneRequest } from "@shared/contracts/delivery-settings";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { accessRefusalCodes, type TransportError } from "@mobile/shared/application/transport-error";
import type { DeliverySettingsError } from "@mobile/features/delivery-settings/application/delivery-settings";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;
const statusByCode = { INVALID_INPUT: 400, UNSUPPORTED_MEDIA_TYPE: 415, PAYLOAD_TOO_LARGE: 413,
  INVALID_DELIVERY_SETTINGS: 422, DELIVERY_SETTINGS_CONFLICT: 409, SERVICE_UNAVAILABLE: 503, INTERNAL_ERROR: 500 };
const optionStatusByCode = { ...statusByCode, ZONE_NOT_FOUND: 404, OPTION_NOT_FOUND: 404, INVALID_DELIVERY_ZONE: 422, INVALID_DELIVERY_OPTION: 422, UNSUPPORTED_COUNTRY: 422 };
const transportCodes: readonly string[] = ["UNAUTHENTICATED", "COMPANY_REQUIRED", "RATE_LIMITED", ...accessRefusalCodes];
const readCodes: readonly string[] = ["SERVICE_UNAVAILABLE", "INTERNAL_ERROR", "UNSUPPORTED_COUNTRY", "INVALID_DELIVERY_SETTINGS"];

/** A refusal is only believed when its code matches the HTTP status and can answer this kind of request. */
function refusal<Code extends string>(error: TransportError, saving: boolean, statuses: Readonly<Record<Code, number>>,
  body: Readonly<{ code: Code; error: string; currentVersion?: number; field?: DeliverySettingsError["field"]; reason?: DeliverySettingsError["reason"] }> | null):
  Result<never, DeliverySettingsError> {
  if (!error.http || transportCodes.includes(error.code)) return err({ code: error.code, message: error.message });
  if (!body || statuses[body.code] !== error.http.status || (!saving && !readCodes.includes(body.code)))
    return err({ code: "INVALID_RESPONSE", message: "Unexpected delivery settings error" });
  const { code, error: message, ...details } = body;
  return err({ code: (code === "INTERNAL_ERROR" ? "SERVER_ERROR" : code) as DeliverySettingsError["code"], message, ...details });
}

function settingsResponse(raw: Result<unknown, TransportError>, saving: boolean): Result<DeliverySettingsResponse, DeliverySettingsError> {
  if (raw.success) {
    const parsed = deliverySettingsSchema.safeParse(raw.data);
    return parsed.success ? ok(parsed.data) : err({ code: "INVALID_RESPONSE", message: "Invalid delivery settings response" });
  }
  const body = deliverySettingsApiErrorSchema.safeParse(raw.error.http?.body);
  return refusal(raw.error, saving, statusByCode, body.success ? { code: body.data.code, error: body.data.error } : null);
}

function optionsResponse(locations: Locations, raw: Result<unknown, TransportError>, saving: boolean): Result<DeliveryOptionsResponse, DeliverySettingsError> {
  if (raw.success) {
    const parsed = deliveryOptionsSchema.safeParse(raw.data);
    const options = parsed.success ? parsed.data.zones.flatMap(zone => zone.options) : [];
    if (!parsed.success || parsed.data.currency !== locations.currency || new Set(parsed.data.zones.map(zone => zone.id)).size !== parsed.data.zones.length ||
      new Set(options.map(option => option.id)).size !== options.length || parsed.data.zones.some(zone => !locations.parseAreaSelection(zone).success) ||
      options.some(option => option.price !== null && (option.price.currency !== parsed.data.currency || option.price.amount < 0)))
      return err({ code: "INVALID_RESPONSE", message: "Invalid delivery options response" });
    return ok(parsed.data);
  }
  const body = deliveryOptionsApiErrorSchema.safeParse(raw.error.http?.body);
  return refusal(raw.error, saving, optionStatusByCode, body.success ? body.data : null);
}

const json = (method: "PUT" | "POST", body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const invalidInput = () => err<DeliverySettingsError>({ code: "INVALID_INPUT", message: "Invalid delivery settings input" });
/** A save always answers the version after the one edited; anything else cannot be trusted. */
const nextVersion = <Saved extends Readonly<{ version: number }>>(result: Result<Saved, DeliverySettingsError>, expected: number) =>
  result.success && result.data.version !== expected + 1 ? err<DeliverySettingsError>({ code: "INVALID_RESPONSE", message: "Unexpected saved version" }) : result;

export function createDeliverySettingsApi(request: Request) {
  const saveOptions = async (locations: Locations, path: string, method: "PUT" | "POST", input: Readonly<{ expectedVersion: number }>) =>
    nextVersion(optionsResponse(locations, await request(path, json(method, input)), true), input.expectedVersion);
  return {
    get: async (): Promise<Result<DeliverySettingsResponse, DeliverySettingsError>> => settingsResponse(await request("/api/delivery-settings"), false),
    save: async (input: SaveDeliverySettingsRequest): Promise<Result<DeliverySettingsResponse, DeliverySettingsError>> => {
      const parsed = saveDeliverySettingsSchema.safeParse(input);
      if (!parsed.success) return invalidInput();
      return nextVersion(settingsResponse(await request("/api/delivery-settings", json("PUT", parsed.data)), true), parsed.data.expectedVersion);
    },
    getOptions: async (locations: Locations): Promise<Result<DeliveryOptionsResponse, DeliverySettingsError>> =>
      optionsResponse(locations, await request("/api/delivery-settings/options"), false),
    /** A null zone id creates the zone. */
    saveZone: async (locations: Locations, zoneId: string | null, input: SaveDeliveryZoneRequest) => {
      const parsed = saveDeliveryZoneSchema.safeParse(input);
      if (!parsed.success) return invalidInput();
      return saveOptions(locations, `/api/delivery-settings/zones${zoneId === null ? "" : `/${encodeURIComponent(zoneId)}`}`, zoneId === null ? "POST" : "PUT", parsed.data);
    },
    createOption: async (locations: Locations, zoneId: string, input: CreateDeliveryOptionRequest) => {
      const parsed = createDeliveryOptionSchema.safeParse(input);
      if (!parsed.success) return invalidInput();
      return saveOptions(locations, `/api/delivery-settings/zones/${encodeURIComponent(zoneId)}/options`, "POST", parsed.data);
    },
    saveOption: async (locations: Locations, optionId: string, input: SaveDeliveryOptionRequest) => {
      const parsed = saveDeliveryOptionSchema.safeParse(input);
      if (!parsed.success) return invalidInput();
      return saveOptions(locations, `/api/delivery-settings/options/${encodeURIComponent(optionId)}`, "PUT", parsed.data);
    },
  };
}
