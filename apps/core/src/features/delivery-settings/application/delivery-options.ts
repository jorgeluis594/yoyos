import { err, ok } from "@shared/functional";
import type { Locations } from "@shared/locations";
import type { Currency } from "@shared/money";
import type { Result } from "@shared/result";
import { initialDeliverySettings, parseDeliverySettings, type CourierCatalogId, type DeliverySettings, type DeliverySettingsError } from "@core/src/features/delivery-settings/domain/delivery-settings";
import { findEditedOption, prepareOption, prepareZone, type CourierChoice, type DeliveryEditError, type OptionEdit, type OptionWrite,
  type ZoneEdit, type ZoneWrite } from "@core/src/features/delivery-settings/domain/delivery-option-edit";
import type { DeliveryZone } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { DeliveryConfiguration } from "@core/src/features/delivery-settings/domain/quotation";
import type { DeliverySettingsAccess } from "@core/src/features/delivery-settings/application/delivery-settings";
import type { QuotationStorageError } from "@core/src/features/delivery-settings/application/create-quotation";
import { checkDeliveryCountry } from "@core/src/features/delivery-settings/domain/quotation";

export type DeliveryOptionsState = Readonly<{ version: number; currency: Currency; home: DeliverySettings["home"]; agency: DeliverySettings["agency"];
  zones: readonly DeliveryZone[]; couriers: readonly CourierChoice[] }>;
export type DeliveryOptionsError = DeliveryEditError | DeliverySettingsError | QuotationStorageError
  | Readonly<{ code: "UNSUPPORTED_COUNTRY"; message: string }>;

export type ReadDeliveryOptionsDependencies = Readonly<{
  read: (companyId: string) => Promise<Result<DeliveryConfiguration, DeliveryOptionsError>>;
  readCouriers: () => Promise<Result<readonly CourierChoice[], DeliveryOptionsError>>;
}>;
type SaveDependencies = ReadDeliveryOptionsDependencies & Readonly<{
  transaction: <T>(companyId: string, work: () => Promise<Result<T, DeliveryOptionsError>>) => Promise<Result<T, DeliveryOptionsError>>;
  readForUpdate: ReadDeliveryOptionsDependencies["read"];
  /** Writes the settings row with its new version, creating it for a company that has none. */
  bumpVersion: (companyId: string, settings: DeliverySettings) => Promise<Result<null, DeliveryOptionsError>>;
}>;
export type SaveDeliveryZoneDependencies = SaveDependencies & Readonly<{
  saveZone: (companyId: string, zone: ZoneWrite) => Promise<Result<null, DeliveryOptionsError>>;
  generateZoneId: () => string;
}>;
export type SaveDeliveryOptionDependencies = SaveDependencies & Readonly<{
  saveOption: (companyId: string, option: OptionWrite, currency: Currency) => Promise<Result<null, DeliveryOptionsError>>;
  findCourier: (courierId: string) => Promise<Result<CourierChoice | null, DeliveryOptionsError>>;
  ensureCompanyCourier: (companyId: string, courierId: CourierCatalogId) => Promise<Result<null, DeliveryOptionsError>>;
  generateOptionId: () => string;
}>;

export type SaveDeliveryZoneInput = ZoneEdit & Readonly<{ expectedVersion: number }>;
export type SaveDeliveryOptionInput = OptionEdit & Readonly<{ expectedVersion: number }>;

type SupportedConfiguration = DeliveryConfiguration & Readonly<{ locations: Locations }>;

function checkCountry(configuration: DeliveryConfiguration): Result<SupportedConfiguration, DeliveryOptionsError> {
  const supported = checkDeliveryCountry(configuration);
  if (!supported.success) return supported;
  return ok({ ...configuration, locations: supported.data });
}

export async function readDeliveryOptions(context: DeliverySettingsAccess, deps: ReadDeliveryOptionsDependencies): Promise<Result<DeliveryOptionsState, DeliveryOptionsError>> {
  const loaded = await deps.read(context.companyId);
  if (!loaded.success) return loaded;
  const configuration = checkCountry(loaded.data);
  if (!configuration.success) return configuration;
  const couriers = await deps.readCouriers();
  if (!couriers.success) return couriers;
  const { settings, currency, zones } = configuration.data;
  return ok({ version: settings.version, currency, home: settings.home, agency: settings.agency, zones, couriers: couriers.data });
}

/** Locks the settings, checks the version the client edited, writes what `write` decides over the current zones and returns the new state. */
function save<Saved>(expectedVersion: number, context: DeliverySettingsAccess, deps: SaveDependencies,
  write: (configuration: SupportedConfiguration) => Promise<Result<Saved, DeliveryOptionsError>>):
  Promise<Result<Readonly<{ state: DeliveryOptionsState; saved: Saved }>, DeliveryOptionsError>> {
  const version = parseDeliverySettings({ ...initialDeliverySettings(), version: expectedVersion });
  if (!version.success) return Promise.resolve(version);
  if (expectedVersion === 2147483647) return Promise.resolve(err({ code: "INVALID_DELIVERY_SETTINGS", message: "Settings version is exhausted" }));
  return deps.transaction(context.companyId, async () => {
    const loaded = await deps.readForUpdate(context.companyId);
    if (!loaded.success) return loaded;
    const configuration = checkCountry(loaded.data);
    if (!configuration.success) return configuration;
    const { settings } = configuration.data;
    if (settings.version !== expectedVersion)
      return err({ code: "DELIVERY_SETTINGS_CONFLICT", reason: "stale_version", currentVersion: settings.version, message: "Settings changed since they were loaded" });
    // The version goes first: a company without settings row gets it before any row that depends on it. A refused edit rolls it back.
    const bumped = await deps.bumpVersion(context.companyId, { ...settings, version: expectedVersion + 1 });
    if (!bumped.success) return bumped;
    const saved = await write(configuration.data);
    if (!saved.success) return saved;
    const state = await readDeliveryOptions(context, deps);
    return state.success ? ok({ state: state.data, saved: saved.data }) : state;
  });
}

/** Writes only the zone's name, places and switch. Its options stay as they are. */
export function saveDeliveryZone(input: SaveDeliveryZoneInput, context: DeliverySettingsAccess, deps: SaveDeliveryZoneDependencies) {
  return save(input.expectedVersion, context, deps, async (configuration) => {
    const zone = prepareZone(input, configuration.zones, deps.generateZoneId, configuration.locations);
    if (!zone.success) return zone;
    const written = await deps.saveZone(context.companyId, zone.data);
    return written.success ? ok(zone.data) : written;
  });
}

/** Writes only one option. The first option of a company with a courier makes it one of the company's couriers. */
export function saveDeliveryOption(input: SaveDeliveryOptionInput, context: DeliverySettingsAccess, deps: SaveDeliveryOptionDependencies) {
  return save(input.expectedVersion, context, deps, async (configuration) => {
    // Refuses an option of another company before the courier is looked up.
    const found = findEditedOption(input.option, configuration.zones);
    if (!found.success) return found;
    const courier = found.data.method === "agency" && input.courierId !== undefined ? await deps.findCourier(input.courierId) : ok(null);
    if (!courier.success) return courier;
    const option = prepareOption(input, { zones: configuration.zones, currency: configuration.currency, courier: courier.data, generateId: deps.generateOptionId });
    if (!option.success) return option;
    if (option.data.courierId !== null) {
      const ensured = await deps.ensureCompanyCourier(context.companyId, option.data.courierId);
      if (!ensured.success) return ensured;
    }
    const written = await deps.saveOption(context.companyId, option.data, configuration.currency);
    return written.success ? ok(option.data) : written;
  });
}
