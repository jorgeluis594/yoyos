import { err, ok } from "@shared/functional";
import { countryCurrencies, isCountry } from "@shared/country";
import type { Currency } from "@shared/money";
import type { Result } from "@shared/result";
import type { DeliverySettingsReadError } from "@core/src/features/delivery-settings/domain/delivery-settings";
import { initialDeliverySettings } from "@core/src/features/delivery-settings/domain/delivery-settings";
import { parseDeliveryZone, type DeliveryZone } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { CoverageConfiguration, DeliveryConfiguration } from "@core/src/features/delivery-settings/domain/quotation";
import type { QuotationStorageError } from "@core/src/features/delivery-settings/application/create-quotation";
import { readDeliverySettings } from "@core/src/features/delivery-settings/infrastructure/delivery-settings-repository";
import { readCourierAgencies, readCourierDepartments } from "@core/src/features/delivery-settings/infrastructure/agency-catalog-repository";
import { courierIdsOf } from "@core/src/features/delivery-settings/application/delivery-zones";
import { locationsFor } from "@shared/countries/locations";
import { extraFeeFromColumns, extraFeeToColumns } from "@core/src/features/delivery-settings/infrastructure/extra-fee-columns";
import { dispatchFromColumns } from "@core/src/features/delivery-settings/infrastructure/dispatch-columns";
import { prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { log } from "@core/src/shared/infrastructure/logger";

type StoredZones = Omit<DeliveryConfiguration, "agencies">;

/** The settings, locked, with every zone and option of the company. */
async function readStoredZones(companyId: string, lockMode: "shared" | "exclusive"): Promise<Result<StoredZones, QuotationStorageError>> {
  requireActiveTransaction(companyId);
  try {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { country: true } });
    if (!company || !isCountry(company.country)) return err({ code: "INTERNAL_ERROR", message: "Invalid stored company country" });
    const settings = await readDeliverySettings(companyId, lockMode);
    if (!settings.success) return err({ code: settings.error.code === "PERSISTENCE_UNAVAILABLE" ? "SERVICE_UNAVAILABLE" : "INTERNAL_ERROR", message: settings.error.message });
    const currency = countryCurrencies[company.country];
    const locations = locationsFor(company.country);
    // An absent settings row is the initial snapshot, even if another transaction creates it later.
    if (!settings.data) return ok({ locations, currency, settings: initialDeliverySettings(), zones: [] });
    // Without a catalog there is no place a zone could name.
    const rows = !locations ? [] : await prisma.deliveryZone.findMany({ where: { companyId }, orderBy: { id: "asc" }, include: {
      departments: { where: { companyId }, orderBy: { departmentCode: "asc" } },
      provinces: { where: { companyId }, orderBy: { provinceCode: "asc" } },
      districts: { where: { companyId }, orderBy: { districtCode: "asc" } },
      options: { where: { companyId }, orderBy: { id: "asc" } } } });
    const zones: DeliveryZone[] = [];
    for (const row of rows) {
      const parsed = parseDeliveryZone({ id: row.id, name: row.name, enabled: row.enabled, departmentCodes: row.departments.map(department => department.departmentCode),
        provinceCodes: row.provinces.map(province => province.provinceCode), districtCodes: row.districts.map(district => district.districtCode),
        options: row.options.map(option => ({ id: option.id, method: option.method, name: option.name, enabled: option.enabled,
          price: option.priceAmount === null ? null : { amount: option.priceAmount.toNumber(), currency: option.priceCurrency }, deliveryPayment: option.deliveryPayment,
          extraFee: extraFeeFromColumns(option), dispatch: dispatchFromColumns(option),
          ...(option.method === "agency" ? { courierId: option.courierId } : {}) })) }, currency, locations!);
      if (!parsed.success) {
        log.error({ event: "delivery_zones_stored_data_invalid", companyId, zoneId: row.id }, "Invalid stored delivery zone");
        return err({ code: "INTERNAL_ERROR", message: "Invalid stored delivery zones" });
      }
      zones.push(parsed.data);
    }
    return ok({ locations, currency, settings: settings.data, zones });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "delivery_zones_read_failed", companyId, err: cause }, "Unable to read delivery zones");
    return err({ code: "SERVICE_UNAVAILABLE", message: "Unable to read delivery zones" });
  }
}

async function withAgencies(stored: Result<StoredZones, QuotationStorageError>, courierZones: (zones: StoredZones["zones"]) => StoredZones["zones"],
  departmentCode?: string): Promise<Result<DeliveryConfiguration, QuotationStorageError>> {
  if (!stored.success) return stored;
  const { locations, zones } = stored.data;
  const agencies = locations ? await readCourierAgencies(courierIdsOf(courierZones(zones)), locations, departmentCode) : ok([]);
  return agencies.success ? ok({ ...stored.data, agencies: agencies.data }) : err(asQuotationError(agencies.error));
}

const asQuotationError = (error: DeliverySettingsReadError): QuotationStorageError =>
  ({ code: error.code === "PERSISTENCE_UNAVAILABLE" ? "SERVICE_UNAVAILABLE" : "INTERNAL_ERROR", message: error.message });

/** Every zone and option with the active agencies of the couriers in use. */
export async function readDeliveryConfiguration(companyId: string, lockMode: "shared" | "exclusive"): Promise<Result<DeliveryConfiguration, QuotationStorageError>> {
  return withAgencies(await readStoredZones(companyId, lockMode), zones => zones);
}

/** For quoting a district: only the agencies of the enabled options' couriers in its department, since proximity never needs another one. */
export async function readDeliveryConfigurationForDistrict(companyId: string, districtCode: string, lockMode: "shared" | "exclusive")
  : Promise<Result<DeliveryConfiguration, QuotationStorageError>> {
  const stored = await readStoredZones(companyId, lockMode);
  return withAgencies(stored, zones => zones.filter(zone => zone.enabled).map(zone => ({ ...zone, options: zone.options.filter(option => option.enabled) })),
    (stored.success ? stored.data.locations?.departmentOfDistrict(districtCode) : null) ?? undefined);
}

/** For coverage, which needs no agency rows, only the departments where each courier has some. */
export async function readCoverageConfiguration(companyId: string, lockMode: "shared" | "exclusive"): Promise<Result<CoverageConfiguration, QuotationStorageError>> {
  const stored = await readStoredZones(companyId, lockMode);
  if (!stored.success) return stored;
  const departments = await readCourierDepartments();
  return departments.success ? ok({ ...stored.data, courierDepartments: departments.data }) : err(asQuotationError(departments.error));
}

export async function writeDeliveryZones(companyId: string, zones: readonly DeliveryZone[], currency: Currency): Promise<Result<null, QuotationStorageError>> {
  requireActiveTransaction(companyId);
  try {
    for (const zone of zones) {
      const data = { name: zone.name, enabled: zone.enabled };
      const updated = await prisma.deliveryZone.updateMany({ where: { companyId, id: zone.id }, data });
      if (updated.count === 0) await prisma.deliveryZone.create({ data: { companyId, id: zone.id, ...data } });
      await prisma.deliveryZoneDistrict.deleteMany({ where: { companyId, zoneId: zone.id } });
      await prisma.deliveryZoneDepartment.deleteMany({ where: { companyId, zoneId: zone.id } });
      await prisma.deliveryZoneProvince.deleteMany({ where: { companyId, zoneId: zone.id } });
      if (zone.departmentCodes.length > 0)
        await prisma.deliveryZoneDepartment.createMany({ data: zone.departmentCodes.map(departmentCode => ({ companyId, zoneId: zone.id, departmentCode })) });
      if (zone.provinceCodes.length > 0)
        await prisma.deliveryZoneProvince.createMany({ data: zone.provinceCodes.map(provinceCode => ({ companyId, zoneId: zone.id, provinceCode })) });
      if (zone.districtCodes.length > 0)
        await prisma.deliveryZoneDistrict.createMany({ data: zone.districtCodes.map(districtCode => ({ companyId, zoneId: zone.id, districtCode })) });
      for (const option of zone.options) {
        const fields = { name: option.name, enabled: option.enabled, priceAmount: option.price === null ? null : option.price.amount, priceCurrency: currency, deliveryPayment: option.deliveryPayment, ...extraFeeToColumns(option.extraFee),
          courierId: option.method === "agency" ? option.courierId : null };
        const changed = await prisma.deliveryOption.updateMany({ where: { companyId, id: option.id }, data: fields });
        if (changed.count === 0) await prisma.deliveryOption.create({ data: { companyId, id: option.id, zoneId: zone.id, method: option.method, ...fields } });
      }
    }
    return ok(null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "delivery_zones_write_failed", companyId, err: cause }, "Unable to save delivery zones");
    return err({ code: "SERVICE_UNAVAILABLE", message: "Unable to save delivery zones" });
  }
}
