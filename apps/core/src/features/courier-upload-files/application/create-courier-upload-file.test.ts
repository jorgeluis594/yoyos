import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { SpreadsheetSheet } from "@core/src/features/courier-upload-files/domain/courier-upload-order";
import { createCourierUploadFile, type CreateCourierUploadFileDependencies } from "@core/src/features/courier-upload-files/application/create-courier-upload-file";
import { peruCourierUploadFormats } from "@core/src/features/courier-upload-files/infrastructure/countries/peru/formats";
import { dispatchDate } from "@core/src/features/courier-upload-files/domain/courier-upload-fixtures";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` as OrderId;
const miraflores = { country: "PE", districtCode: "150122", district: "Miraflores", province: "Lima", department: "Lima" };
const recipient = { name: "Ana Torres Díaz", phone: "999", identity: { kind: "document", documentType: "national_id", document: "12345678" } };
const home = { method: "home", recipient, destination: { ...miraflores, address: "Calle 2", instructions: null } };
const store = { method: "store", recipient, pickupPoint: {}, settingsVersion: 1 };
const order = (n: number, patch: object = {}) => ({ id: uuid(n), number: 1000 + n, cancelled: false, buyer: null, scheduledDispatchDate: null, delivery: home, ...patch }) as unknown as OrderAggregate;
const olva = peruCourierUploadFormats[1];

function setup(orders: OrderAggregate[], overrides: Partial<CreateCourierUploadFileDependencies> = {}) {
  const sheets: SpreadsheetSheet[] = [];
  const deps: CreateCourierUploadFileDependencies = {
    formats: peruCourierUploadFormats,
    loadOrders: vi.fn(async (ids: readonly OrderId[]) => ok(orders.filter((item) => ids.includes(item.id)))),
    writeSpreadsheet: vi.fn(async (sheet: SpreadsheetSheet) => { sheets.push(sheet); return ok(Buffer.from("xlsx")); }),
    today: () => dispatchDate("2026-12-09"),
    ...overrides,
  };
  return { deps, sheets };
}
const shipmentNumbers = (sheet: SpreadsheetSheet) => sheet.rows.map((row) => row[0]);

describe("createCourierUploadFile", () => {
  test("exports one row per found order in the requested order", async () => {
    const { deps, sheets } = setup([order(1), order(2), order(3)]);
    const result = await createCourierUploadFile({ format: "olva", orderIds: [uuid(3), uuid(1), uuid(2)] }, deps);
    expect(result).toEqual(ok({ fileName: "CargaMasiva_Olva_2026-12-09.xlsx", bytes: Buffer.from("xlsx"), requested: 3, exported: 3, notFound: 0 }));
    expect(sheets[0]).toMatchObject({ name: "InputData", headers: olva.headers });
    expect(shipmentNumbers(sheets[0])).toEqual([1, 2, 3]);
    expect(deps.loadOrders).toHaveBeenCalledTimes(1);
  });

  test("skips ids the company does not have and reports them as not found", async () => {
    const { deps, sheets } = setup([order(1), order(2)]);
    const result = await createCourierUploadFile({ format: "olva", orderIds: [uuid(404), uuid(2), uuid(1)] }, deps);
    expect(result).toMatchObject({ success: true, data: { requested: 3, exported: 2, notFound: 1 } });
    expect(sheets[0].rows).toHaveLength(2);
    expect(shipmentNumbers(sheets[0])).toEqual([1, 2]);
  });

  test("rejects a format the company's country does not offer", async () => {
    const { deps } = setup([order(1)]);
    const result = await createCourierUploadFile({ format: "fedex", orderIds: [uuid(1)] }, deps);
    expect(result).toEqual(err({ code: "FORMAT_NOT_AVAILABLE", message: expect.any(String) }));
    expect(deps.loadOrders).not.toHaveBeenCalled();
    const none = await createCourierUploadFile({ format: "olva", orderIds: [uuid(1)] }, { ...deps, formats: [] });
    expect(none).toMatchObject({ success: false, error: { code: "FORMAT_NOT_AVAILABLE" } });
  });

  test("fails with orders not found when no requested order belongs to the company", async () => {
    const { deps } = setup([order(1)]);
    const result = await createCourierUploadFile({ format: "olva", orderIds: [uuid(404)] }, deps);
    expect(result).toEqual(err({ code: "ORDERS_NOT_FOUND", message: expect.any(String) }));
    expect(deps.writeSpreadsheet).not.toHaveBeenCalled();
  });

  test("exports cancelled, pickup and unassigned orders like any other", async () => {
    const { deps, sheets } = setup([order(1, { cancelled: true }), order(2, { delivery: store }), order(3, { delivery: null, buyer: { contactId: null, name: "Luis", phone: "911" } })]);
    const result = await createCourierUploadFile({ format: "olva", orderIds: [uuid(1), uuid(2), uuid(3)] }, deps);
    expect(result).toMatchObject({ success: true, data: { exported: 3 } });
    expect(sheets[0].rows).toHaveLength(3);
    expect(sheets[0].rows[2][olva.headers.indexOf("Nombres")]).toBe("Luis");
  });

  test("propagates persistence unavailable without writing a file", async () => {
    const { deps } = setup([], { loadOrders: vi.fn(async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" })) });
    const result = await createCourierUploadFile({ format: "olva", orderIds: [uuid(1)] }, deps);
    expect(result).toEqual(err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }));
    expect(deps.writeSpreadsheet).not.toHaveBeenCalled();
  });

  test("fails the whole file with invalid stored data when an order cannot be read", async () => {
    const { deps } = setup([], { loadOrders: vi.fn(async () => err({ code: "INVALID_STORED_DATA" as const, message: "bad order" })) });
    const result = await createCourierUploadFile({ format: "olva", orderIds: [uuid(1), uuid(2)] }, deps);
    expect(result).toEqual(err({ code: "INVALID_STORED_DATA", message: "bad order" }));
    expect(deps.writeSpreadsheet).not.toHaveBeenCalled();
  });

  test("propagates a spreadsheet writer failure", async () => {
    const { deps } = setup([order(1)], { writeSpreadsheet: vi.fn(async () => err({ code: "SPREADSHEET_WRITE_FAILED" as const, message: "boom" })) });
    const result = await createCourierUploadFile({ format: "olva", orderIds: [uuid(1)] }, deps);
    expect(result).toEqual(err({ code: "SPREADSHEET_WRITE_FAILED", message: "boom" }));
  });
});
