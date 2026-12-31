import { err, ok } from "@shared/functional";
import type { Locations } from "@shared/locations";
import type { Currency } from "@shared/money";
import type { Result } from "@shared/result";
import { addMissingCouriers, initialDeliverySettings, parseDeliverySettings, type CourierCatalogEntry, type CourierCatalogId, type CourierId, type DeliverySettings, type DeliverySettingsError, type DeliverySettingsReadError } from "@core/src/features/delivery-settings/domain/delivery-settings";
import { prepareDeliveryZones, type DeliveryZone, type DeliveryZoneInput, type DeliveryZoneError } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { DeliverySettingsAccess } from "@core/src/features/delivery-settings/application/delivery-settings";
import type { QuotationStorageError } from "@core/src/features/delivery-settings/application/create-quotation";
import type { DeliveryConfiguration } from "@core/src/features/delivery-settings/domain/quotation";
import type { DeliveryAgency } from "@core/src/features/delivery-settings/domain/delivery-agency";
import { checkDeliveryCountry } from "@core/src/features/delivery-settings/domain/quotation";

export type DeliveryZonesState = Readonly<{
  home: DeliverySettings["home"]; agency: DeliverySettings["agency"]; version: number; currency: Currency; zones: readonly DeliveryZone[];
  agencies: readonly DeliveryAgency[]; // the active catalog agencies of the couriers in use
  /** The places of the company's country, to name the agencies' districts. */
  locations: Locations;
  /** Set by a save: how many agency options changed courier. */
  courierChangedCount?: number;
}>;
export type DeliveryZonesError = DeliveryZoneError | DeliverySettingsError | QuotationStorageError
  | Readonly<{ code: "UNSUPPORTED_COUNTRY"; message: string }>;
export type SaveDeliveryZonesInput = Readonly<{ expectedVersion: number; zones: readonly DeliveryZoneInput[] }>;
export type ReadDeliveryConfiguration = (companyId: string) => Promise<Result<DeliveryConfiguration, QuotationStorageError>>;
export type SaveDeliveryZonesDependencies = Readonly<{
  transaction: <T>(companyId: string, work: () => Promise<Result<T, DeliveryZonesError>>) => Promise<Result<T, DeliveryZonesError>>;
  readForUpdate: ReadDeliveryConfiguration;
  saveSettings: (companyId: string, settings: DeliverySettings) => Promise<Result<null, DeliverySettingsError>>;
  readAgencies: (ids: readonly string[], locations: Locations) => Promise<Result<readonly DeliveryAgency[], QuotationStorageError>>;
  readCourierAgencies: (courierIds: readonly CourierCatalogId[], locations: Locations) => Promise<Result<readonly DeliveryAgency[], QuotationStorageError>>;
  readCourierCatalog: () => Promise<Result<readonly CourierCatalogEntry[], DeliverySettingsReadError>>; // every catalog courier, enabled or not: quotation gates on catalog availability
  saveZones: (companyId: string, zones: readonly DeliveryZone[], currency: Currency) => Promise<Result<null, QuotationStorageError>>;
  generateZoneId: () => string;
  generateOptionId: () => string;
  generateCourierId: () => CourierId;
}>;

function zonesState(configuration: DeliveryConfiguration, locations: Locations): DeliveryZonesState {
  return { home: configuration.settings.home, agency: configuration.settings.agency, version: configuration.settings.version,
    currency: configuration.currency, zones: configuration.zones, agencies: configuration.agencies, locations };
}

export async function getDeliveryZones(context: DeliverySettingsAccess, read: ReadDeliveryConfiguration): Promise<Result<DeliveryZonesState, DeliveryZonesError>> {
  const loaded = await read(context.companyId);
  if (!loaded.success) return loaded;
  const supported = checkDeliveryCountry(loaded.data);
  if (!supported.success) return supported;
  return ok(zonesState(loaded.data, supported.data));
}

export async function saveDeliveryZones(input: SaveDeliveryZonesInput, context: DeliverySettingsAccess, deps: SaveDeliveryZonesDependencies): Promise<Result<DeliveryZonesState, DeliveryZonesError>> {
  const version = parseDeliverySettings({ ...initialDeliverySettings(), version: input.expectedVersion });
  if (!version.success) return version;
  if (input.expectedVersion === 2147483647) return err({ code: "INVALID_DELIVERY_SETTINGS", message: "Settings version is exhausted" });
  return deps.transaction(context.companyId, async () => {
    const loaded = await deps.readForUpdate(context.companyId);
    if (!loaded.success) return loaded;
    const configuration = loaded.data;
    const supported = checkDeliveryCountry(configuration);
    if (!supported.success) return supported;
    if (configuration.settings.version !== input.expectedVersion)
      return err({ code: "DELIVERY_SETTINGS_CONFLICT", reason: "stale_version", currentVersion: configuration.settings.version, message: "Settings changed since they were loaded" });
    const requested = [...new Set(input.zones.flatMap(zone => zone.options.flatMap(option => option.method === "agency" ? option.agencyIds : [])))];
    const agencies = await deps.readAgencies(requested, supported.data);
    if (!agencies.success) return agencies;
    const zones = prepareDeliveryZones(input.zones, { current: configuration.zones, agencies: agencies.data,
      currency: configuration.currency, locations: supported.data, generateZoneId: deps.generateZoneId, generateOptionId: deps.generateOptionId });
    if (!zones.success) return zones;
    const used = courierIdsOf(zones.data);
    const known = configuration.settings.couriers;
    const catalog = used.every(courierId => known.some(courier => courier.catalogId === courierId)) ? ok([]) : await deps.readCourierCatalog();
    if (!catalog.success) return catalog;
    const couriers = addMissingCouriers(known, used, catalog.data, deps.generateCourierId);
    const settings: DeliverySettings = { ...configuration.settings, couriers, version: input.expectedVersion + 1 };
    const savedSettings = await deps.saveSettings(context.companyId, settings);
    if (!savedSettings.success) return savedSettings;
    const savedZones = await deps.saveZones(context.companyId, zones.data, configuration.currency);
    if (!savedZones.success) return savedZones;
    const offered = await deps.readCourierAgencies(used, supported.data);
    if (!offered.success) return offered;
    const before = new Map(configuration.zones.flatMap(zone => zone.options.map(option => [option.id, option] as const)));
    const courierChangedCount = zones.data.flatMap(zone => zone.options).filter(option => {
      const stored = before.get(option.id);
      return option.method === "agency" && stored?.method === "agency" && stored.courierId !== option.courierId;
    }).length;
    return ok({ ...zonesState({ ...configuration, settings, zones: zones.data, agencies: offered.data }, supported.data), courierChangedCount });
  });
}

/** The couriers the options of these zones ship with, turned off or not. */
export function courierIdsOf(zones: readonly DeliveryZone[]): readonly CourierCatalogId[] {
  return [...new Set(zones.flatMap(zone => zone.options.flatMap(option => option.method === "agency" && option.courierId !== null ? [option.courierId] : [])))];
}
