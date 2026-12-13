import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { DispatchDate } from "@shared/dispatch-date";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { toCourierUploadOrder, type CourierUploadFormat, type SpreadsheetSheet } from "@core/src/features/courier-upload-files/domain/courier-upload-order";

export type CreateCourierUploadFileInput = Readonly<{ format: string; orderIds: readonly OrderId[] }>;
export type CreateCourierUploadFileError = Readonly<{
  code: "FORMAT_NOT_AVAILABLE" | "ORDERS_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA" | "SPREADSHEET_WRITE_FAILED";
  message: string;
}>;
export type CreateCourierUploadFileDependencies = Readonly<{
  /** Formats of the company's country, chosen in composition; empty when the country has none. */
  formats: readonly CourierUploadFormat[];
  /** The company's orders among these ids, in one query; ids of another company or unknown are absent. */
  loadOrders: (ids: readonly OrderId[]) => Promise<Result<readonly OrderAggregate[], CreateCourierUploadFileError>>;
  writeSpreadsheet: (sheet: SpreadsheetSheet) => Promise<Result<Buffer, CreateCourierUploadFileError>>;
  /** Today's calendar date in the sales time zone. */
  today: () => DispatchDate;
}>;
export type CourierUploadFile = Readonly<{ fileName: string; bytes: Buffer; requested: number; exported: number; notFound: number }>;

/** Read-only: one row per found order, in the requested order, written with the chosen format of the company's country. */
export async function createCourierUploadFile(
  input: CreateCourierUploadFileInput, deps: CreateCourierUploadFileDependencies,
): Promise<Result<CourierUploadFile, CreateCourierUploadFileError>> {
  const format = deps.formats.find((candidate) => candidate.id === input.format);
  if (!format) return err({ code: "FORMAT_NOT_AVAILABLE", message: "The format is not available for the company's country" });
  const loaded = await deps.loadOrders(input.orderIds);
  if (!loaded.success) return loaded;
  const byId = new Map(loaded.data.map((order) => [order.id, order]));
  const rows = input.orderIds.flatMap((id) => {
    const order = byId.get(id);
    return order ? [order] : [];
  }).map((order, index) => format.row(toCourierUploadOrder(order), index + 1));
  if (!rows.length) return err({ code: "ORDERS_NOT_FOUND", message: "None of the requested orders belongs to the company" });
  const written = await deps.writeSpreadsheet({ name: format.sheetName, headers: format.headers, rows });
  if (!written.success) return written;
  return ok({ fileName: format.fileName(deps.today()), bytes: written.data, requested: input.orderIds.length, exported: rows.length, notFound: input.orderIds.length - rows.length });
}
