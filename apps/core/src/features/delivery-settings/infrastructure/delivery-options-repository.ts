import { randomUUID } from "node:crypto";
import { err, ok } from "@shared/functional";
import type { Currency } from "@shared/money";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { CourierCatalogId } from "@core/src/features/delivery-settings/domain/delivery-settings";
import type { CourierChoice, OptionWrite, ZoneWrite } from "@core/src/features/delivery-settings/domain/delivery-option-edit";
import type { QuotationStorageError } from "@core/src/features/delivery-settings/application/create-quotation";
import { readCourierDepartments } from "@core/src/features/delivery-settings/infrastructure/agency-catalog-repository";
import { extraFeeToColumns } from "@core/src/features/delivery-settings/infrastructure/extra-fee-columns";

type StorageResult<T> = Promise<Result<T, QuotationStorageError>>;

async function stored<T>(event: string, companyId: string | undefined, work: () => StorageResult<T>): StorageResult<T> {
  try { return await work(); }
  catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event, companyId, err: cause }, "Unable to complete delivery options persistence");
    return err({ code: "SERVICE_UNAVAILABLE", message: "Unable to complete delivery options persistence" });
  }
}

async function departmentsByCourier(): StorageResult<ReadonlyMap<string, readonly string[]>> {
  const read = await readCourierDepartments();
  return read.success ? ok(new Map(read.data.map(courier => [courier.courierId as string, courier.departmentCodes])))
    : err({ code: "SERVICE_UNAVAILABLE", message: read.error.message });
}

const choice = (row: Readonly<{ id: string; name: string }>, departments: ReadonlyMap<string, readonly string[]>): CourierChoice => {
  const departmentCodes = departments.get(row.id) ?? [];
  // Only active couriers with active agencies have departments.
  return { id: row.id as CourierCatalogId, name: row.name, selectable: departmentCodes.length > 0, departmentCodes };
};

/** Every catalog courier, retired ones included, so an option that names one can still be shown. */
export function readCourierChoices(): StorageResult<readonly CourierChoice[]> {
  return stored("courier_choices_read_failed", undefined, async () => {
    const rows = await prisma.courier.findMany({ select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }] });
    const departments = await departmentsByCourier();
    return departments.success ? ok(rows.map(row => choice(row, departments.data))) : departments;
  });
}

export function findCourierChoice(courierId: string): StorageResult<CourierChoice | null> {
  return stored("courier_choice_read_failed", undefined, async () => {
    const row = await prisma.courier.findUnique({ where: { id: courierId }, select: { id: true, name: true } });
    if (!row) return ok(null);
    const departments = await departmentsByCourier();
    return departments.success ? ok(choice(row, departments.data)) : departments;
  });
}

/** The company's stable identity of a courier. One that already exists is left as it is. */
export function ensureCompanyCourier(companyId: string, courierId: CourierCatalogId): StorageResult<null> {
  requireActiveTransaction(companyId);
  return stored("company_courier_write_failed", companyId, async () => {
    await prisma.companyCourier.createMany({ data: [{ id: randomUUID(), companyId, courierId, enabled: true }], skipDuplicates: true });
    return ok(null);
  });
}

export type ZoneName = Readonly<{ id: string; name: string; enabled: boolean }>;

/** Only what names a zone, without its places, options or agencies. A country without zones has none stored. */
export function readZoneNames(companyId: string): StorageResult<readonly ZoneName[]> {
  requireActiveTransaction(companyId);
  return stored("delivery_zone_names_read_failed", companyId, async () =>
    ok(await prisma.deliveryZone.findMany({ where: { companyId }, select: { id: true, name: true, enabled: true }, orderBy: { id: "asc" } })));
}

export function writeDeliveryZone(companyId: string, zone: ZoneWrite): StorageResult<null> {
  requireActiveTransaction(companyId);
  return stored("delivery_zone_write_failed", companyId, async () => {
    const data = { name: zone.name, enabled: zone.enabled };
    const updated = await prisma.deliveryZone.updateMany({ where: { companyId, id: zone.id }, data });
    if (updated.count === 0) await prisma.deliveryZone.create({ data: { companyId, id: zone.id, ...data } });
    const own = { companyId, zoneId: zone.id };
    await prisma.deliveryZoneDepartment.deleteMany({ where: own });
    await prisma.deliveryZoneProvince.deleteMany({ where: own });
    await prisma.deliveryZoneDistrict.deleteMany({ where: own });
    if (zone.departmentCodes.length > 0) await prisma.deliveryZoneDepartment.createMany({ data: zone.departmentCodes.map(departmentCode => ({ ...own, departmentCode })) });
    if (zone.provinceCodes.length > 0) await prisma.deliveryZoneProvince.createMany({ data: zone.provinceCodes.map(provinceCode => ({ ...own, provinceCode })) });
    if (zone.districtCodes.length > 0) await prisma.deliveryZoneDistrict.createMany({ data: zone.districtCodes.map(districtCode => ({ ...own, districtCode })) });
    return ok(null);
  });
}

/** One row. The chosen agencies of the previous version are not touched: current clients name a courier. */
export function writeDeliveryOption(companyId: string, option: OptionWrite, currency: Currency): StorageResult<null> {
  requireActiveTransaction(companyId);
  return stored("delivery_option_write_failed", companyId, async () => {
    const fields = { name: option.name, enabled: option.enabled, priceAmount: option.price?.amount ?? null, priceCurrency: currency,
      deliveryPayment: option.deliveryPayment, ...extraFeeToColumns(option.extraFee), courierId: option.courierId,
      dispatchWeekdays: [...option.dispatch?.weekdays ?? []], transitDays: option.dispatch?.transitDays ?? null };
    const updated = await prisma.deliveryOption.updateMany({ where: { companyId, id: option.id }, data: fields });
    if (updated.count === 0) await prisma.deliveryOption.create({ data: { companyId, id: option.id, zoneId: option.zoneId, method: option.method, ...fields } });
    return ok(null);
  });
}
