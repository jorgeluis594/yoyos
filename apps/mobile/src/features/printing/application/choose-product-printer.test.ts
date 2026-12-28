import { err, ok } from "@shared/functional";
import { createChooseProductPrinter } from "@mobile/features/printing/application/choose-product-printer";
import type { PrinterSelection } from "@mobile/features/printing/domain/printing";

const selection = (adapterId: string): PrinterSelection => ({ printer: { id: adapterId as never, adapterId: adapterId as never, displayName: adapterId, model: "model" }, locator: adapterId as never });
const storeBrother = selection("brother");
const phoneBrother = selection("brother");
const tspl = selection("tspl");
const seller = { account: "c:u", dispatches: true, everyBranch: false };
const miraflores = { id: "miraflores", name: "Miraflores" };

function setup() {
  const readCurrentBranch = jest.fn(async (): Promise<unknown> => ok({ kind: "at", branch: miraflores, options: [miraflores] }));
  const readStorePrinter = jest.fn(async (): Promise<unknown> => ok({ branch: miraflores, printer: storeBrother }));
  const phonePrinter = jest.fn(async (): Promise<unknown> => ok(phoneBrother));
  const usability = jest.fn(() => "usable" as const);
  const choose = createChooseProductPrinter({
    readCurrentBranch: readCurrentBranch as never, readStorePrinter: readStorePrinter as never, phonePrinter: phonePrinter as never, usability,
    paperFor: (printer) => printer.printer.adapterId === ("brother" as never) ? { format: { widthMm: 62, heightMm: 29 }, profile: { widthPx: 696, heightPx: 271, dpiX: 300, dpiY: 300 } } : null,
  });
  return { choose, readCurrentBranch, readStorePrinter, phonePrinter, usability };
}

test("uses the store's printer when it can print product labels", async () => {
  const { choose, readStorePrinter, phonePrinter } = setup();
  expect(await choose(seller)).toEqual(ok({ source: "store", branchId: "miraflores", selection: storeBrother }));
  expect(readStorePrinter).toHaveBeenCalledWith("miraflores");
  expect(phonePrinter).not.toHaveBeenCalled();
});

test.each([
  ["another printer", ok({ branch: null, printer: tspl })],
  ["no printer", ok({ branch: null, printer: null })],
  ["an unreadable printer", err({ code: "STORE_PRINTER_UNREADABLE", message: "x" })],
])("uses the phone's Brother when the store has %s", async (_case, stored) => {
  const { choose, readStorePrinter } = setup();
  readStorePrinter.mockResolvedValueOnce(stored);
  expect(await choose(seller)).toEqual(ok({ source: "phone", selection: phoneBrother }));
});

test("uses the phone's Brother when this phone cannot use the store's", async () => {
  const { choose, usability } = setup();
  usability.mockReturnValueOnce("not-on-this-phone" as never);
  expect(await choose(seller)).toEqual(ok({ source: "phone", selection: phoneBrother }));
});

test("a phone with another printer saved is treated as without one", async () => {
  const { choose, readStorePrinter, phonePrinter } = setup();
  readStorePrinter.mockResolvedValue(ok({ branch: null, printer: null }));
  phonePrinter.mockResolvedValue(ok(tspl));
  expect(await choose(seller)).toEqual(ok(null));
});

test("without a Brother on the phone and with the store or the branch unread, says the store's printer is unread", async () => {
  const { choose, readCurrentBranch, readStorePrinter, phonePrinter } = setup();
  phonePrinter.mockResolvedValue(ok(null));
  readStorePrinter.mockResolvedValueOnce(err({ code: "STORE_PRINTER_UNREADABLE", message: "x" }));
  expect(await choose(seller)).toMatchObject({ success: false, error: { code: "STORE_PRINTER_UNREADABLE" } });
  readCurrentBranch.mockResolvedValueOnce(err({ code: "PLACES_UNREADABLE", message: "x" }));
  expect(await choose(seller)).toMatchObject({ success: false, error: { code: "STORE_PRINTER_UNREADABLE" } });
});

test("readings that take longer than the limit count as unread", async () => {
  jest.useFakeTimers();
  try {
    const { choose, readStorePrinter } = setup();
    readStorePrinter.mockReturnValueOnce(new Promise(() => {}));
    const chosen = choose(seller);
    await jest.advanceTimersByTimeAsync(3000);
    expect(await chosen).toEqual(ok({ source: "phone", selection: phoneBrother }));
  } finally {
    jest.useRealTimers();
  }
});

test.each(["ask", "none"])("a person without a known branch (%s) uses the phone's printer", async (kind) => {
  const { choose, readCurrentBranch, readStorePrinter } = setup();
  readCurrentBranch.mockResolvedValueOnce(ok({ kind, options: [] }));
  expect(await choose(seller)).toEqual(ok({ source: "phone", selection: phoneBrother }));
  expect(readStorePrinter).not.toHaveBeenCalled();
});

test("a warehouse keeper never asks the server for the store's printer", async () => {
  const { choose, readCurrentBranch, readStorePrinter } = setup();
  expect(await choose({ ...seller, dispatches: false })).toEqual(ok({ source: "phone", selection: phoneBrother }));
  expect(readCurrentBranch).not.toHaveBeenCalled();
  expect(readStorePrinter).not.toHaveBeenCalled();
});
