import { err, ok } from "@shared/functional";
import type { LabelPrinter } from "@shared/label-printer";
import type { LocalNetworkAddress } from "@shared/local-network-address";
import { createPrintingOperations } from "@mobile/features/printing/application/printing-operations";
import { createStorePrinter, type StorePrinterApi } from "@mobile/features/printing/application/store-printer";
import type { LabelPurpose, PrinterSelection } from "@mobile/features/printing/domain/printing";
import { brotherAdapter } from "@mobile/features/printing/infrastructure/brother-adapter";
import { tsplAdapter } from "@mobile/features/printing/infrastructure/tspl/tspl-adapter";
import { Platform } from "react-native";

const address = (value: string) => value as LocalNetworkAddress;
const brother: LabelPrinter = { adapter: "brother", model: "QL-810W", connection: { kind: "wifi", address: address("192.168.1.40"), identity: { kind: "serial", value: "E1" } } };
const macBrother: LabelPrinter = { ...brother, connection: { kind: "wifi", address: address("192.168.1.41"), identity: { kind: "mac", value: "AA:BB:CC:DD:EE:FF" } } };
const network: LabelPrinter = { adapter: "tspl", model: null, connection: { kind: "network", address: address("192.168.1.50") } };
const bluetooth: LabelPrinter = { adapter: "tspl", model: "TD402S", connection: { kind: "bluetooth", address: "00:11:22:33:AA:BB", name: "TD402S-1A2B" } };

const operations = (ios: boolean, adapters = ios ? [tsplAdapter] : [brotherAdapter, tsplAdapter]) => createPrintingOperations({
  adapters, describeOnly: ios ? [brotherAdapter] : [],
  preferences: { read: async () => ok(null), write: async () => ok(undefined) },
  temporaryDocuments: { remove: async () => ok(undefined) }, refreshStoreAddress: async () => undefined, reportDiagnostic: jest.fn(),
});

const platform = Platform.OS;
beforeEach(() => { Platform.OS = "android"; });
afterEach(() => { Platform.OS = platform; });

test("a printer goes to the store's value and back without losing its connection, for every adapter", () => {
  const phone = operations(false);
  for (const printer of [brother, macBrother, network, bluetooth, { ...bluetooth, model: "XP-420B" }]) {
    const selection = phone.fromLabelPrinter(printer)!;
    expect(phone.toLabelPrinter(selection)).toEqual(printer);
  }
});

test("an iPhone names the Brother and a Bluetooth printer but cannot use them", () => {
  Platform.OS = "ios";
  const phone = operations(true);
  const theirs = phone.fromLabelPrinter(brother)!;
  const paired = phone.fromLabelPrinter(bluetooth)!;
  expect(phone.describe(theirs)).toMatchObject({ model: "Brother QL-810W", connection: { kind: "wifi", address: "192.168.1.40" } });
  expect(phone.describe(paired)).toMatchObject({ model: "TPL TD402S", connection: { kind: "bluetooth" } });
  expect([theirs, paired].map(phone.usability)).toEqual(["not-on-this-phone", "not-on-this-phone"]);
  expect(phone.usability(phone.fromLabelPrinter(network)!)).toBe("usable");
});

test("the search for product labels uses only printers that can print them", async () => {
  const brotherSearch = jest.fn(async () => ({ printers: [], problems: [] }));
  const tsplSearch = jest.fn(async () => ({ printers: [], problems: [] }));
  const phone = operations(false, [{ ...brotherAdapter, discover: brotherSearch }, { ...tsplAdapter, discover: tsplSearch }]);
  await phone.discoverPrinters({ purpose: "product" as LabelPurpose, known: null });
  expect(brotherSearch).toHaveBeenCalled();
  expect(tsplSearch).not.toHaveBeenCalled();
  await phone.discoverPrinters({ purpose: "dispatch", known: null });
  expect(tsplSearch).toHaveBeenCalled();
});

function storeOf(api: Partial<StorePrinterApi>) {
  const phone = operations(false);
  const reportDiagnostic = jest.fn();
  const store = createStorePrinter({
    api: { read: jest.fn(), save: jest.fn(), updateAddress: jest.fn(), ...api },
    toLabelPrinter: phone.toLabelPrinter, fromLabelPrinter: phone.fromLabelPrinter, reportDiagnostic,
  });
  return { store, phone, reportDiagnostic };
}

test("a store value of an unknown adapter is unreadable, never an absent printer", async () => {
  const unknown = { adapter: "zebra", model: null, connection: network.connection } as unknown as LabelPrinter;
  const { store, reportDiagnostic } = storeOf({ read: async () => ok({ branch: null, printer: unknown }) });
  expect(await store.read(null)).toMatchObject({ success: false, error: { code: "STORE_PRINTER_UNREADABLE" } });
  expect(reportDiagnostic).toHaveBeenCalledWith({ event: "store_printer_request_failed", operation: "read", code: "UNKNOWN_PRINTER" });
});

test("a refused branch is told apart from any other failure to read or save", async () => {
  const refused = async () => err({ code: "BRANCH_NOT_ALLOWED", message: "no" });
  const offline = async () => err({ code: "NETWORK_ERROR", message: "offline" });
  const refusing = storeOf({ read: refused, save: refused });
  const selection = refusing.phone.fromLabelPrinter(network) as PrinterSelection;
  expect(await refusing.store.read("b")).toMatchObject({ error: { code: "BRANCH_NOT_ALLOWED" } });
  expect(await refusing.store.save("b", selection)).toMatchObject({ error: { code: "BRANCH_NOT_ALLOWED" } });
  const unreachable = storeOf({ read: offline, save: offline });
  expect(await unreachable.store.read("b")).toMatchObject({ error: { code: "STORE_PRINTER_UNREADABLE" } });
  expect(await unreachable.store.save("b", selection)).toMatchObject({ error: { code: "STORE_PRINTER_NOT_SAVED" } });
});

test("only the new address of a printer known by identity is reported, and a failure is only logged", async () => {
  const updateAddress = jest.fn(async () => err({ code: "NETWORK_ERROR", message: "offline" }));
  const { store, phone, reportDiagnostic } = storeOf({ updateAddress });
  await store.refreshAddress({ branchId: "b", selection: phone.fromLabelPrinter(network)! });
  expect(updateAddress).not.toHaveBeenCalled();
  await store.refreshAddress({ branchId: "b", selection: phone.fromLabelPrinter(brother)! });
  expect(updateAddress).toHaveBeenCalledWith({ branchId: "b", identity: { kind: "serial", value: "E1" }, address: "192.168.1.40" });
  expect(reportDiagnostic).toHaveBeenCalledWith({ event: "store_printer_request_failed", operation: "refresh_address", code: "NETWORK_ERROR" });
});
