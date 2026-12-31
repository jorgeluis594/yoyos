import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { randomUUID } from "node:crypto";
import { err, ok } from "@shared/functional";
import { locationsFor } from "@shared/countries/locations";
import { offeredDispatchDays } from "@shared/dispatch-days";
import { salesCalendarDay } from "@shared/orders-date";
import { readOptionDispatchPlan } from "@core/src/features/delivery-settings/infrastructure/option-dispatch-repository";
import type { AppError, Result } from "@shared/result";
import { afterTransactionCommit, getCompanyId, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCourierCatalog, getDeliverySettings, saveDeliverySettings, type DeliverySettingsAccess, type SaveDeliverySettingsInput } from "@core/src/features/delivery-settings/application/delivery-settings";
import { listCompanyCouriers } from "@core/src/features/delivery-settings/application/list-company-couriers";
import { readCompanyCouriers, readCourierCatalog, readDeliverySettings, writeDeliverySettings } from "@core/src/features/delivery-settings/infrastructure/delivery-settings-repository";
import type { CourierCatalogId, CourierId, DeliverySettingsReadError } from "@core/src/features/delivery-settings/domain/delivery-settings";
import { getAgencyCatalog } from "@core/src/features/delivery-settings/application/agency-catalog";
import { readAgencies, readAgencyCatalog, readCourierAgencies } from "@core/src/features/delivery-settings/infrastructure/agency-catalog-repository";
import { getDeliveryZones, saveDeliveryZones, type SaveDeliveryZonesInput } from "@core/src/features/delivery-settings/application/delivery-zones";
import { readCoverageConfiguration, readDeliveryConfiguration, readDeliveryConfigurationForDistrict, writeDeliveryZones } from "@core/src/features/delivery-settings/infrastructure/delivery-zones-repository";
import { createQuotation, type CreateQuotationInput, type QuotationStorageError } from "@core/src/features/delivery-settings/application/create-quotation";
import { quoteForChat, type QuoteForChatDependencies, type QuoteForChatInput } from "@core/src/features/delivery-settings/application/quote-for-chat";
import { findRateWithQuotation, insertQuotationWithRates } from "@core/src/features/delivery-settings/infrastructure/quotation-repository";

import { offeredZones } from "@core/src/features/delivery-settings/domain/quotation";
import { getCheckoutDeliveryOptions } from "@core/src/features/delivery-settings/application/get-checkout-delivery-options";
import type { CompanyId } from "@shared/identity";
import { resolveSelectedDeliveryRate } from "@core/src/features/delivery-settings/application/resolve-selected-delivery-rate";
import type { ResolveSelectedRateInput } from "@core/src/features/delivery-settings/domain/selected-delivery-rate";

async function quotationTransaction<T, E extends AppError>(companyId: string, work: () => Promise<Result<T, E>>): Promise<Result<T, E | QuotationStorageError>> {
  if (getCompanyId() !== companyId) throw new Error("Quotation company differs from tenant context");
  try { return await withinTransaction(work); }
  catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "quotation_transaction_failed", companyId, err: cause }, "Unable to complete quotation transaction");
    return err({ code: "SERVICE_UNAVAILABLE", message: "Unable to complete quotation transaction" });
  }
}

async function settingsTransaction<T, E extends AppError>(context: DeliverySettingsAccess, operation: string, expectedVersion: number | undefined,
  work: () => Promise<Result<T, E>>): Promise<Result<T, E | DeliverySettingsReadError>> {
  if (getCompanyId() !== context.companyId) throw new Error("Settings company differs from tenant context");
  try { return await withinTransaction(work); }
  catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "delivery_settings_transaction_failed", operation, companyId: context.companyId, userId: context.userId,
      expectedVersion, transactionOutcome: "unknown", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "Unable to complete delivery settings transaction");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to complete delivery settings transaction" });
  }
}

async function agencyRead<T>(read: Promise<Result<T, DeliverySettingsReadError>>): Promise<Result<T, QuotationStorageError>> {
  const found = await read;
  return found.success ? found : err({ code: found.error.code === "PERSISTENCE_UNAVAILABLE" ? "SERVICE_UNAVAILABLE" : "INTERNAL_ERROR", message: found.error.message });
}

export const deliverySettings = {
  /** The delivery of an order taken in a chat; the order capabilities come from the caller, which also runs it in the company's context. */
  quoteForChat: (input: QuoteForChatInput, orderCapabilities: Pick<QuoteForChatDependencies, "activeFreeDeliveries" | "previewOrderTotal">) => quoteForChat(input, {
    ...orderCapabilities, createQuotation: (destination) => deliverySettings.createQuotation(destination), getStoreSettings: (companyId) => deliverySettings.getForCompany(companyId),
  }),
  /** The store's couriers by name, disabled included, read without locking the settings row. */
  listCouriers: (companyId: string) => listCompanyCouriers({ companyId }, readCompanyCouriers),
  getForCompany: (companyId: string) => quotationTransaction(companyId,
    () => getDeliverySettings({ companyId }, id => readDeliverySettings(id, "shared", undefined, "confirm_checkout"))),
  getCheckoutDeliveryOptions: (companyId: string) => quotationTransaction(companyId,
    () => getCheckoutDeliveryOptions({ companyId: companyId as CompanyId }, { readCoverageForShare: id => readCoverageConfiguration(id, "shared") })),
  /** The methods, zones and options the store offers, with their prices, for what the buyer's cart says before choosing a delivery. */
  getOfferedDelivery: (companyId: string) => quotationTransaction(companyId, async () => {
    const read = await readCoverageConfiguration(companyId, "shared");
    return read.success ? ok({ settings: read.data.settings, zones: offeredZones(read.data) }) : read;
  }),
  createQuotation: (input: CreateQuotationInput) => createQuotation(input, {
    generateId: randomUUID, clock: () => new Date(), insertQuotationWithRates,
    readConfigurationForShare: (companyId, districtCode) => readDeliveryConfigurationForDistrict(companyId, districtCode, "shared"),
    transaction: quotationTransaction,
  }),
  resolveSelectedDeliveryRate: (input: ResolveSelectedRateInput) => quotationTransaction(input.companyId,
    () => resolveSelectedDeliveryRate(input, { findRateWithQuotation, clock: () => new Date(),
      readConfigurationForShare: (companyId, districtCode) => readDeliveryConfigurationForDistrict(companyId, districtCode, "shared") })),
  /** The days an option of the company offers now, enabled or not; null without dispatch days or without that option. */
  readOptionDispatch: (companyId: string, optionId: string) => quotationTransaction(companyId, async () => {
    const read = await readOptionDispatchPlan(companyId, optionId);
    return read.success ? ok(read.data?.plan ? offeredDispatchDays(read.data.plan, salesCalendarDay(new Date())) : null) : read;
  }),
  getZones: (context: DeliverySettingsAccess) => settingsTransaction(context, "get_delivery_zones", undefined,
    () => getDeliveryZones(context, companyId => readDeliveryConfiguration(companyId, "shared"))),
  /** The save of installed apps, which sends every zone at once. */
  async saveZones(input: SaveDeliveryZonesInput, context: DeliverySettingsAccess) {
    const result = await saveDeliveryZones(input, context, {
      transaction: (_companyId, work) => settingsTransaction(context, "save_delivery_zones", input.expectedVersion, work),
      readForUpdate: companyId => readDeliveryConfiguration(companyId, "exclusive"),
      saveSettings: writeDeliverySettings, saveZones: writeDeliveryZones,
      readAgencies: (ids, locations) => agencyRead(readAgencies(ids, locations)), readCourierAgencies: (courierIds, locations) => agencyRead(readCourierAgencies(courierIds, locations)),
      readCourierCatalog: () => readCourierCatalog("all"), generateZoneId: randomUUID, generateOptionId: randomUUID, generateCourierId: () => randomUUID() as CourierId,
    });
    if (!result.success) return result;
    const { courierChangedCount, ...state } = result.data;
    // While this appears, installed apps still save through this route and its module cannot be removed.
    afterTransactionCommit(() => log.info({ event: "delivery_zones_saved_by_installed_app", companyId: context.companyId, userId: context.userId,
      optionCount: state.zones.reduce((count, zone) => count + zone.options.length, 0), courierChangedCount,
      settingsVersion: state.version }, "Delivery zones saved by the replacement of every zone"));
    return ok(state);
  },
  get: (context: DeliverySettingsAccess, operation = "get_delivery_settings") => settingsTransaction(context, operation, undefined,
    () => getDeliverySettings(context, (companyId) => readDeliverySettings(companyId, "shared", undefined, operation))),
  getCourierCatalog: (context: DeliverySettingsAccess) => settingsTransaction(context, "get_courier_catalog", undefined, () => getCourierCatalog(() => readCourierCatalog())),
  /** Agencies are named with the places of the company's country; a country without a catalog has none to show. */
  getAgencyCatalog: (courierId: CourierCatalogId, context: DeliverySettingsAccess, country: string) => {
    const locations = locationsFor(country);
    return settingsTransaction(context, "get_agency_catalog", undefined, async () => {
      const found = await getAgencyCatalog(courierId, { readCourierCatalog: () => readCourierCatalog(),
        readAgencyCatalog: async id => locations ? readAgencyCatalog(id, locations) : ok([]) });
      return found.success ? ok({ agencies: found.data, locations }) : found;
    });
  },
  async save(input: SaveDeliverySettingsInput, context: DeliverySettingsAccess) {
    const started = performance.now();
    const result = await saveDeliverySettings(input, context, {
      transaction: (_companyId, work) => settingsTransaction(context, "save_delivery_settings", input.expectedVersion, work),
      findForUpdate: (companyId) => readDeliverySettings(companyId, "exclusive", input.expectedVersion),
      save: writeDeliverySettings,
    });
    const durationMs = Math.round(performance.now() - started);
    if (result.success) afterTransactionCommit(() => log.info({ event: "delivery_settings_saved", operation: "save_delivery_settings", companyId: context.companyId,
      userId: context.userId, expectedVersion: input.expectedVersion, savedVersion: result.data.version,
      agencyEnabled: result.data.agency.enabled, couriersCount: result.data.couriers.length, enabledCouriersCount: result.data.couriers.filter(courier => courier.enabled).length,
      homeEnabled: result.data.home.enabled, storeEnabled: result.data.store.enabled, pickupConfigured: result.data.store.pickupPoint !== null,
      transactionOutcome: "committed", durationMs }, "Delivery settings saved"));
    else if (result.error.code === "DELIVERY_SETTINGS_CONFLICT") log.debug({ event: "delivery_settings_conflict", operation: "save_delivery_settings", companyId: context.companyId,
      userId: context.userId, expectedVersion: input.expectedVersion, currentVersion: result.error.currentVersion,
      reason: result.error.reason, errorCode: result.error.code }, "Delivery settings conflict");
    return result;
  },
};
