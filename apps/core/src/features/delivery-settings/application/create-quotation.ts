import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { Currency } from "@shared/money";
import type { Result } from "@shared/result";
import { offeredDispatchDays, type OfferedDispatch } from "@shared/dispatch-days";
import { salesCalendarDay } from "@shared/orders-date";
import type { PeruDistrictCode } from "@shared/peru-geography";
import { applicableDeliveryOptions, buildQuotationWithRates, parseQuotationCompanyId, parseQuotationDestination,
  type DeliveryConfiguration, type QuotationError, type QuotationWithRates } from "@core/src/features/delivery-settings/domain/quotation";

export type CreateQuotationInput = Readonly<{
  companyId: string; country: string; districtCode: string; address: string | null; instructions: string | null;
  /** The option of an order's saved delivery, to get its current days back. */
  savedOptionId?: string;
}>;
/** `savedOption` is null without a saved option of this company; its `dispatch` is its current one, also when it is turned off. */
export type CreatedQuotation = QuotationWithRates & Readonly<{ savedOption: Readonly<{ dispatch: OfferedDispatch | null }> | null }>;
export type QuotationStorageError = Readonly<{ code: "SERVICE_UNAVAILABLE" | "INTERNAL_ERROR"; message: string }>;
export type CreateQuotationError = QuotationError | QuotationStorageError;
export type CreateQuotationDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, CreateQuotationError>>) => Promise<Result<T, CreateQuotationError>>;
  readConfigurationForShare: (companyId: CompanyId, districtCode: PeruDistrictCode) => Promise<Result<DeliveryConfiguration, QuotationStorageError>>;
  insertQuotationWithRates: (value: QuotationWithRates, currency: Currency) => Promise<Result<null, QuotationStorageError>>;
  generateId: () => string;
  clock: () => Date;
}>;

export async function createQuotation(input: CreateQuotationInput, deps: CreateQuotationDependencies): Promise<Result<CreatedQuotation, CreateQuotationError>> {
  const company = parseQuotationCompanyId(input.companyId);
  if (!company.success) return company;
  const destination = parseQuotationDestination({ country: input.country, districtCode: input.districtCode, address: input.address, instructions: input.instructions });
  if (!destination.success) return destination;
  return deps.transaction(company.data, async () => {
    const loaded = await deps.readConfigurationForShare(company.data, destination.data.districtCode);
    if (!loaded.success) return loaded;
    const configuration = loaded.data;
    if (configuration.country !== "PE") return err({ code: "UNSUPPORTED_COUNTRY", message: "Delivery zones are available only for Peru businesses" });
    if (configuration.currency !== "PEN") return err({ code: "INVALID_DELIVERY_SETTINGS", message: "Peru delivery settings must use PEN" });
    const applicable = applicableDeliveryOptions(configuration, destination.data.districtCode);
    const now = deps.clock();
    const quotation = buildQuotationWithRates({ id: deps.generateId(), companyId: company.data, createdAt: now, destination: destination.data,
      configuration, rateIds: applicable.map(() => deps.generateId()) });
    if (!quotation.success) return quotation;
    const inserted = await deps.insertQuotationWithRates(quotation.data, configuration.currency);
    if (!inserted.success) return inserted;
    const saved = configuration.zones.flatMap(zone => zone.options).find(option => option.id === input.savedOptionId?.toLowerCase());
    return ok({ ...quotation.data, savedOption: saved ? { dispatch: saved.dispatch && offeredDispatchDays(saved.dispatch, salesCalendarDay(now)) } : null });
  });
}
