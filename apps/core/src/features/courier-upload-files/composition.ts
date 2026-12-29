import { err } from "@shared/functional";
import type { Country } from "@shared/country";
import { salesCalendarDay } from "@shared/orders-date";
import { log } from "@core/src/shared/infrastructure/logger";
import { orders, type CompanyId, type OrderId } from "@core/src/features/orders";
import { createCourierUploadFile, type CreateCourierUploadFileError, type CreateCourierUploadFileInput } from "@core/src/features/courier-upload-files/application/create-courier-upload-file";
import type { CourierUploadFormat } from "@core/src/features/courier-upload-files/domain/courier-upload-order";
import { peruCourierUploadFormats } from "@core/src/features/courier-upload-files/infrastructure/countries/peru/formats";
import { writeSpreadsheet } from "@core/src/features/courier-upload-files/infrastructure/spreadsheet-writer";

/** The formats belong to the company's country; a country without a module has none and the order list shows no export button. */
const formatsByCountry: Partial<Record<Country, readonly CourierUploadFormat[]>> = { PE: peruCourierUploadFormats };
const formatsOf = (country: Country): readonly CourierUploadFormat[] => formatsByCountry[country] ?? [];

type Company = Readonly<{ id: string; country: Country }>;

/** Needs the company context (withTenantIsolation), which the API middleware opens. Never logs customer data. */
export const courierUploadFiles = {
  /** Id and name of every format of the country, in display order. */
  formats: (country: Country): readonly Readonly<{ id: string; name: string }>[] => formatsOf(country).map(({ id, name }) => ({ id, name })),
  create: async (company: Company, body: Readonly<{ format: string; orderIds: readonly string[] }>) => {
    const request: CreateCourierUploadFileInput = { format: body.format, orderIds: body.orderIds as readonly OrderId[] };
    const startedAt = performance.now();
    const requested = request.orderIds.length;
    const result = await createCourierUploadFile(request, {
      formats: formatsOf(company.country),
      loadOrders: async (ids) => {
        const found = await orders.getAggregatesByIds(ids, company.id as CompanyId);
        if (found.success) return found;
        const error: CreateCourierUploadFileError = found.error.code === "PERSISTENCE_UNAVAILABLE"
          ? { code: "PERSISTENCE_UNAVAILABLE", message: found.error.message } : { code: "INVALID_STORED_DATA", message: "Invalid stored data" };
        return err(error);
      },
      writeSpreadsheet,
      today: () => salesCalendarDay(new Date()),
    });
    if (result.success) log.info({ event: "courier_upload_file_created", format: request.format, requested, exported: result.data.exported,
      notFound: result.data.notFound, durationMs: Math.round(performance.now() - startedAt) }, "courier_upload_file_created");
    else if (result.error.code === "FORMAT_NOT_AVAILABLE" || result.error.code === "ORDERS_NOT_FOUND")
      log.warn({ event: "courier_upload_file_rejected", format: request.format, requested, errorCode: result.error.code }, "courier_upload_file_rejected");
    else log.error({ event: "courier_upload_file_failed", format: request.format, requested, errorCode: result.error.code,
      stage: result.error.code === "SPREADSHEET_WRITE_FAILED" ? "write_spreadsheet" : "load_orders" }, "courier_upload_file_failed");
    return result;
  },
};
