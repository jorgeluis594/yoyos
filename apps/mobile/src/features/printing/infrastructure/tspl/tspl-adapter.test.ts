import { choosePhonePrinter, findFromPhone, searchFromPhone } from "@mobile/features/printing/testing/phone-choice";
import { PermissionsAndroid, Platform } from "react-native";
import { ok } from "@shared/functional";
import { createPrintingOperations } from "@mobile/features/printing/application/printing-operations";
import type { PrinterSelection } from "@mobile/features/printing/domain/printing";
import { createPrinterPreference } from "@mobile/features/printing/infrastructure/printer-preference";
import { parseTsplSelection, tsplAdapter } from "@mobile/features/printing/infrastructure/tspl/tspl-adapter";

const mockNative = { scanNetwork: jest.fn(), scanBluetooth: jest.fn(), open: jest.fn(), exchange: jest.fn(), write: jest.fn(), finish: jest.fn(), close: jest.fn() };
const mockPixels = jest.fn();
let mockIds = 0;
jest.mock("expo", () => ({ requireOptionalNativeModule: () => mockNative }));
jest.mock("expo-crypto", () => ({ randomUUID: () => `link-${++mockIds}` }));
jest.mock("@mobile/features/printing/infrastructure/tspl/label-pixels", () => ({ readLabelPixels: (...args: unknown[]) => mockPixels(...args) }));

const done = { status: "ok" };
const data = (value: unknown) => ({ status: "ok", data: value });
const error = (code: string, started?: boolean) => ({ status: "error", code, ...(started === undefined ? {} : { started }) });
const bytes = (...values: number[]) => data(new Uint8Array(values));
const reply = (text: string) => data(new Uint8Array([...text].map((c) => c.charCodeAt(0))));
const ready = () => bytes(0);
const silence = () => bytes();
const device = (name: string | null, category: string, last: string) => ({ address: `AA:BB:CC:DD:EE:${last}`, name, category });
const document = { uri: "file:///cache/yoyos-label-1.png", widthPx: 800, heightPx: 1200 };
const copies = 1 as never;

let permission: { check: jest.SpyInstance; request: jest.SpyInstance; requestMultiple: jest.SpyInstance };
const onPlatform = (os: "android" | "ios", version = 34) => {
  jest.replaceProperty(Platform, "OS", os as never);
  jest.spyOn(Platform, "Version", "get").mockReturnValue(version);
};
const answerPermissions = (answer: "granted" | "denied") => {
  permission.check.mockResolvedValue(answer === "granted");
  permission.request.mockResolvedValue(answer);
  permission.requestMultiple.mockResolvedValue({ [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN]: answer, [PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]: answer });
};

beforeEach(() => {
  jest.restoreAllMocks();
  mockIds = 0;
  for (const call of Object.values(mockNative)) call.mockReset().mockResolvedValue(done);
  mockNative.scanNetwork.mockResolvedValue(data([]));
  mockNative.scanBluetooth.mockResolvedValue(data([]));
  mockNative.finish.mockResolvedValue(data({ delivered: true }));
  mockNative.exchange.mockResolvedValue(ready());
  mockPixels.mockReset().mockResolvedValue({ widthPx: 800, heightPx: 1200, bytes: new Uint8Array(120_000).fill(0xff) });
  permission = { check: jest.spyOn(PermissionsAndroid, "check"), request: jest.spyOn(PermissionsAndroid, "request"), requestMultiple: jest.spyOn(PermissionsAndroid, "requestMultiple") };
  answerPermissions("granted");
  onPlatform("android");
});

const search = (inUse: PrinterSelection | null = null) => tsplAdapter.discover({ inUse, onUpdate: () => undefined });
async function networkPrinter(address = "192.168.1.50") {
  mockNative.scanNetwork.mockResolvedValueOnce(data([{ host: address }]));
  const { printers } = await search();
  return printers.find(({ printer }) => printer.id === `tspl:network:${address}`)!;
}
async function bluetoothPrinter(name: string | null = "TD402S-1A2B") {
  mockNative.scanBluetooth.mockResolvedValueOnce(data([device(name, "printer", "01")]));
  return (await search()).printers[0];
}
const send = async (selection: PrinterSelection) => {
  const resolved = await tsplAdapter.resolve(selection, "dispatch");
  if (!resolved.success) throw new Error(resolved.error.message);
  return tsplAdapter.send({ printer: resolved.data, purpose: "dispatch", document, copies });
};
const sent = { success: true, data: { confirmation: "delivered" } };
const failure = (code: string, outcome: string) => ({ success: false, error: { code, outcome } });

test("a network search sends no bytes and lists what it finds as unidentified", async () => {
  mockNative.scanNetwork.mockResolvedValue(data([{ host: "192.168.1.40" }, { host: "192.168.1.50" }]));
  const { printers, problems } = await search();
  expect(problems).toEqual([]);
  expect(printers.map((found) => tsplAdapter.describe(found))).toEqual([
    { model: null, connection: { kind: "network", address: "192.168.1.40" }, completion: "sent" },
    { model: null, connection: { kind: "network", address: "192.168.1.50" }, completion: "sent" },
  ]);
  expect(printers[0].printer).toMatchObject({ model: "unknown", displayName: "TSPL" });
  expect(mockNative.scanNetwork).toHaveBeenCalledWith(expect.objectContaining({ port: 9100, skipHosts: [] }));
  for (const call of [mockNative.open, mockNative.exchange, mockNative.write]) expect(call).not.toHaveBeenCalled();
});

test("a search during a batch does not connect to the printer in use", async () => {
  const network = await networkPrinter();
  const listed = await search(network);
  expect(mockNative.scanNetwork).toHaveBeenLastCalledWith(expect.objectContaining({ skipHosts: ["192.168.1.50"] }));
  expect(listed.printers).toEqual([network]);
  expect(mockNative.scanBluetooth).toHaveBeenLastCalledWith({ durationMs: 8000 });

  const bluetooth = await bluetoothPrinter();
  expect((await search(bluetooth)).printers).toEqual([bluetooth]);
  expect(mockNative.scanBluetooth).toHaveBeenLastCalledWith({ durationMs: 0 });

  const brother = { printer: { id: "serial:A" as never, adapterId: "brother" as never, displayName: "Brother", model: "QL-810W" },
    locator: JSON.stringify({ version: 1, adapterId: "brother", model: "QL-810W", identity: { kind: "serial", value: "A" }, lastKnownIp: "192.168.1.40" }) as never };
  expect((await search(brother)).printers).toEqual([]);
  expect(mockNative.scanNetwork).toHaveBeenLastCalledWith(expect.objectContaining({ skipHosts: ["192.168.1.40"] }));
  expect(mockNative.open).not.toHaveBeenCalled();
});

test("each source reports as soon as it ends, with its problems", async () => {
  mockNative.scanNetwork.mockResolvedValue(error("NO_LOCAL_NETWORK"));
  let endBluetooth: (value: unknown) => void = () => undefined;
  mockNative.scanBluetooth.mockReturnValue(new Promise((resolve) => { endBluetooth = resolve; }));
  const updates: unknown[] = [];
  const searching = tsplAdapter.discover({ inUse: null, onUpdate: (update) => updates.push(update) });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(updates).toMatchObject([{ printers: [], problems: [{ code: "NO_LOCAL_NETWORK" }] }]);
  endBluetooth(error("BLUETOOTH_OFF"));
  expect(await searching).toMatchObject({ problems: [{ code: "NO_LOCAL_NETWORK" }, { code: "BLUETOOTH_OFF" }] });
});

test("lists Bluetooth printers and unknown named devices, and hides headphones", async () => {
  mockNative.scanBluetooth.mockResolvedValue(data([
    device("Audifonos", "other", "01"), device(null, "unknown", "02"), device("Etiquetas", "unknown", "03"),
    device(null, "printer", "04"), device("XP-420B", "other", "05"), device("Ticketera", "printer", "06"),
  ]));
  const { printers } = await search();
  expect(printers.map(({ printer }) => [printer.id.slice(-2), printer.model])).toEqual([["03", "unknown"], ["04", "unknown"], ["05", "XP-420B"], ["06", "unknown"]]);
});

test("a failed Bluetooth search still lists the paired printers and reports the problem", async () => {
  mockNative.scanBluetooth.mockResolvedValueOnce(error("SCAN_FAILED")).mockResolvedValueOnce(data([device("XP-420B", "printer", "01")]));
  expect(await search()).toMatchObject({ printers: [{ printer: { model: "XP-420B" } }], problems: [{ code: "DISCOVERY_FAILED" }] });
  expect(mockNative.scanBluetooth.mock.calls).toEqual([[{ durationMs: 8000 }], [{ durationMs: 0 }]]);
});

test("reads the model from a Bluetooth name with a suffix", async () => {
  const selection = await bluetoothPrinter("TD402S-1A2B");
  expect(selection.printer).toMatchObject({ model: "TD402S", displayName: "TPL TD402S" });
  expect(tsplAdapter.describe(selection)).toEqual({ model: "TPL TD402S", connection: { kind: "bluetooth", address: "AA:BB:CC:DD:EE:01", name: "TD402S-1A2B" }, completion: "sent" });
  expect(await tsplAdapter.prepare(selection)).toEqual(ok(selection));
  expect(mockNative.exchange).not.toHaveBeenCalled();
});

const memory = () => {
  const stored = new Map<string, string>();
  return createPrinterPreference({ getItemAsync: async (key) => stored.get(key) ?? null, setItemAsync: async (key, value) => { stored.set(key, value); } },
    (selection) => parseTsplSelection(selection) !== null);
};
const operationsWith = (preferences: ReturnType<typeof memory>) => createPrintingOperations({ adapters: [tsplAdapter], preferences,
  temporaryDocuments: { remove: async () => ok(undefined) }, refreshStoreAddress: async () => undefined, reportDiagnostic: jest.fn() });

test("the saved Bluetooth printer keeps the model it reported", async () => {
  const preferences = memory();
  const operations = operationsWith(preferences);
  mockNative.scanBluetooth.mockResolvedValue(data([device("BT Printer", "printer", "01")]));
  const [found] = (await searchFromPhone(operations)).printers;
  mockNative.exchange.mockResolvedValueOnce(ready()).mockResolvedValueOnce(reply("XP-420B\r\n"));
  expect(await choosePhonePrinter(operations, found, () => true)).toMatchObject({ success: true });
  const again = (await searchFromPhone(operations)).printers;
  expect(again).toHaveLength(1);
  expect(again[0].printer.model).toBe("XP-420B");
});

test("a TSPL printer added by address is still chosen after closing the app and signing out", async () => {
  const preferences = memory();
  const operations = operationsWith(preferences);
  mockNative.exchange.mockResolvedValue(silence());
  const found = await findFromPhone(operations, { address: "192,168,1,50", found: [] });
  if (!found.success) throw new Error(found.error.message);
  await choosePhonePrinter(operations, found.data, () => true);
  // The preference is the phone's: a new app start, whoever signs in, reads it.
  const restarted = await operationsWith(preferences).loadPhonePrinter();
  expect(restarted).toMatchObject({ success: true, data: { printer: { id: "tspl:network:192.168.1.50" } } });
});

test("a typed address where nothing responds is an error", async () => {
  mockNative.open.mockResolvedValue(error("CONNECT_FAILED"));
  expect(await tsplAdapter.locate!("192.168.1.50" as never)).toMatchObject({ success: false, error: { code: "PRINTER_NOT_RESPONDING" } });
  expect(mockNative.close).toHaveBeenCalledWith("link-1");
});

test("asks the model only to a chosen printer that answered the status", async () => {
  const selection = await networkPrinter();
  mockNative.exchange.mockResolvedValueOnce(ready()).mockResolvedValueOnce(reply("XP-420B"));
  const prepared = await tsplAdapter.prepare(selection);
  expect(prepared).toMatchObject({ success: true, data: { printer: { model: "XP-420B", displayName: "Xprinter XP-420B" } } });
  expect(mockNative.exchange.mock.calls.map(([, sentBytes]) => String.fromCharCode(...sentBytes))).toEqual(["\x1b!?", "~!T\r\n"]);

  mockNative.exchange.mockClear().mockResolvedValue(reply("ready"));
  expect(await tsplAdapter.prepare(selection)).toEqual(ok(selection));
  expect(mockNative.exchange).toHaveBeenCalledTimes(1);
});

test("a chosen network printer that does not answer is kept without a model", async () => {
  const selection = await networkPrinter();
  mockNative.open.mockResolvedValueOnce(error("CONNECT_FAILED"));
  expect(await tsplAdapter.prepare(selection)).toEqual(ok(selection));
  mockNative.exchange.mockResolvedValue(silence());
  expect(await tsplAdapter.prepare(selection)).toEqual(ok(selection));
  expect(mockNative.exchange).toHaveBeenCalledTimes(1);
});

test("opening, status and model of a chosen network printer share 2 s", async () => {
  const selection = await networkPrinter();
  let now = 1_000;
  jest.spyOn(Date, "now").mockImplementation(() => now);
  const after = (ms: number, value: unknown) => async () => { now += ms; return value; };
  mockNative.open.mockImplementationOnce(after(1_200, done));
  mockNative.exchange.mockImplementationOnce(after(500, ready())).mockImplementationOnce(after(0, reply("XP-420B")));
  await tsplAdapter.prepare(selection);
  expect(mockNative.open).toHaveBeenLastCalledWith(expect.any(String), expect.anything(), 2_000);
  expect(mockNative.exchange.mock.calls.map((call) => call[2])).toEqual([800, 300]);

  mockNative.exchange.mockClear();
  mockNative.open.mockImplementationOnce(after(2_000, done));
  expect(await tsplAdapter.prepare(selection)).toEqual(ok(selection));
  expect(mockNative.exchange).not.toHaveBeenCalled();
});

test("choosing over Bluetooth waits for pairing, and a rejected one is an error", async () => {
  const selection = await bluetoothPrinter(null);
  mockNative.open.mockResolvedValueOnce(error("CONNECT_FAILED"));
  expect(await tsplAdapter.prepare(selection)).toMatchObject({ success: false, error: { code: "BLUETOOTH_CONNECTION_FAILED" } });
  expect(mockNative.open).toHaveBeenCalledWith("link-1", { kind: "bluetooth", address: "AA:BB:CC:DD:EE:01" }, 40_000);
  answerPermissions("denied");
  expect(await tsplAdapter.prepare(selection)).toMatchObject({ success: false, error: { code: "BLUETOOTH_PERMISSION_DENIED" } });
});

test("an answering network printer is sent the label and asked again, with its limits", async () => {
  const selection = await networkPrinter();
  expect(await send(selection)).toEqual(sent);
  expect(mockNative.open).toHaveBeenCalledWith("link-1", { kind: "network", host: "192.168.1.50", port: 9100 }, 5_000);
  expect(mockNative.exchange.mock.calls.map((call) => call[2])).toEqual([1_500, 10_000]);
  expect(mockNative.write).toHaveBeenCalledWith("link-1", expect.any(Uint8Array), 60_000);
  expect(mockNative.finish).not.toHaveBeenCalled();
  expect(mockNative.close).toHaveBeenCalledWith("link-1");
  expect(await send(selection)).toEqual(sent);
  expect(mockNative.open).toHaveBeenLastCalledWith("link-2", expect.anything(), 5_000);
});

test("a printer that is off is not-sent and nothing is written", async () => {
  const network = await networkPrinter();
  const bluetooth = await bluetoothPrinter();
  mockNative.open.mockResolvedValue(error("CONNECT_FAILED"));
  expect(await send(network)).toMatchObject(failure("PRINTER_NOT_RESPONDING", "not-sent"));
  expect(await send(bluetooth)).toMatchObject(failure("BLUETOOTH_CONNECTION_FAILED", "not-sent"));
  expect(mockNative.write).not.toHaveBeenCalled();
});

test("a connection lost before the label says the printer could not be reached, over either connection", async () => {
  const network = await networkPrinter();
  const bluetooth = await bluetoothPrinter();
  mockNative.exchange.mockResolvedValue(error("CONNECTION_LOST"));
  expect(await send(network)).toMatchObject(failure("PRINTER_NOT_RESPONDING", "not-sent"));
  expect(await send(bluetooth)).toMatchObject(failure("BLUETOOTH_CONNECTION_FAILED", "not-sent"));
  expect(mockNative.write).not.toHaveBeenCalled();
  mockNative.exchange.mockResolvedValue(ready());
  mockNative.write.mockResolvedValue(error("CONNECTION_LOST", false));
  expect(await send(network)).toMatchObject(failure("PRINTER_NOT_RESPONDING", "not-sent"));
  expect(await send(bluetooth)).toMatchObject(failure("BLUETOOTH_CONNECTION_FAILED", "not-sent"));
});

test("an unreadable image is not-sent and nothing is written", async () => {
  const selection = await networkPrinter();
  mockPixels.mockResolvedValue(null);
  expect(await send(selection)).toMatchObject(failure("LABEL_IMAGE_UNREADABLE", "not-sent"));
  expect(mockNative.open).not.toHaveBeenCalled();
});

test.each([[0x01, "COVER_OPEN"], [0x05, "COVER_OPEN"], [0x04, "PAPER_EMPTY"]])("status %s is %s, not-sent and nothing is written", async (status, code) => {
  const selection = await networkPrinter();
  mockNative.exchange.mockResolvedValue(bytes(status));
  expect(await send(selection)).toMatchObject(failure(code, "not-sent"));
  expect(mockNative.write).not.toHaveBeenCalled();
});

test("a connection lost after the write started is uncertain", async () => {
  const selection = await networkPrinter();
  mockNative.write.mockResolvedValueOnce(error("CONNECTION_LOST", true));
  expect(await send(selection)).toMatchObject(failure("CONNECTION_LOST", "unknown"));
  mockNative.write.mockResolvedValueOnce({ status: "queued" });
  expect(await send(selection)).toMatchObject(failure("CONNECTION_LOST", "unknown"));
  mockNative.exchange.mockResolvedValueOnce(ready()).mockResolvedValueOnce(error("CONNECTION_LOST"));
  expect(await send(selection)).toMatchObject(failure("CONNECTION_LOST", "unknown"));
});

test("a write that stalls is uncertain at its limit", async () => {
  const selection = await bluetoothPrinter();
  // The native module closes the connection at the limit it was given.
  mockNative.write.mockImplementation(async (_id, _job, timeoutMs) => (timeoutMs === 60_000 ? error("CONNECTION_LOST", true) : done));
  expect(await send(selection)).toMatchObject(failure("CONNECTION_LOST", "unknown"));
});

test("a printer that stops answering after the label is uncertain", async () => {
  const selection = await networkPrinter();
  mockNative.exchange.mockResolvedValueOnce(ready()).mockResolvedValueOnce(silence());
  expect(await send(selection)).toMatchObject(failure("DELIVERY_UNCONFIRMED", "unknown"));
});

test("a late reply to the first status does not count as sent", async () => {
  const selection = await bluetoothPrinter();
  mockNative.exchange.mockResolvedValueOnce(silence()).mockResolvedValue(ready());
  mockNative.finish.mockResolvedValue(data({ delivered: false }));
  expect(await send(selection)).toMatchObject(failure("DELIVERY_UNCONFIRMED", "unknown"));
  mockNative.exchange.mockReset().mockResolvedValueOnce(reply("late text")).mockResolvedValue(ready());
  expect(await send(selection)).toMatchObject(failure("DELIVERY_UNCONFIRMED", "unknown"));
  expect(mockNative.exchange).toHaveBeenCalledTimes(1);
});

test("a network printer that never answers counts as sent when it closes or the system confirms the data", async () => {
  const selection = await networkPrinter();
  mockNative.exchange.mockResolvedValue(silence());
  expect(await send(selection)).toEqual(sent);
  expect(mockNative.finish).toHaveBeenCalledWith("link-1", 6_000);
});

test("a network printer that never answers is uncertain when the system cannot confirm the data, as on Android 7", async () => {
  const selection = await networkPrinter();
  mockNative.exchange.mockResolvedValue(silence());
  mockNative.finish.mockResolvedValueOnce(data({ delivered: false }));
  expect(await send(selection)).toMatchObject(failure("DELIVERY_UNCONFIRMED", "unknown"));
  mockNative.finish.mockResolvedValueOnce(error("CONNECTION_LOST"));
  expect(await send(selection)).toMatchObject(failure("CONNECTION_LOST", "unknown"));
});

test("a Bluetooth printer that answers after the label counts as sent", async () => {
  const selection = await bluetoothPrinter();
  expect(await send(selection)).toEqual(sent);
  expect(mockNative.open).toHaveBeenCalledWith("link-1", expect.anything(), 10_000);
  expect(mockNative.exchange.mock.calls.map((call) => call[2])).toEqual([2_000, 20_000]);
});

test("a Bluetooth printer that never answers is uncertain, also when it was switched off midway", async () => {
  const selection = await bluetoothPrinter();
  mockNative.exchange.mockResolvedValue(silence());
  // Whatever the module claims, the end of a Bluetooth write is no evidence.
  expect(await send(selection)).toMatchObject(failure("DELIVERY_UNCONFIRMED", "unknown"));
  mockNative.write.mockResolvedValueOnce(error("CONNECTION_LOST", true));
  expect(await send(selection)).toMatchObject(failure("CONNECTION_LOST", "unknown"));
});

test("a revoked Bluetooth permission is not-sent and does not ask again", async () => {
  const selection = await bluetoothPrinter();
  permission.requestMultiple.mockClear();
  answerPermissions("denied");
  expect(await send(selection)).toMatchObject(failure("BLUETOOTH_PERMISSION_DENIED", "not-sent"));
  expect(mockNative.open).not.toHaveBeenCalled();
  expect(permission.requestMultiple).not.toHaveBeenCalled();
});

test("asks for the Bluetooth permission only when searching", async () => {
  const selection = await bluetoothPrinter();
  expect(permission.requestMultiple).toHaveBeenCalledTimes(1);
  await tsplAdapter.prepare(selection);
  await send(selection);
  expect(permission.requestMultiple).toHaveBeenCalledTimes(1);
  expect(permission.request).not.toHaveBeenCalled();

  answerPermissions("denied");
  mockNative.scanBluetooth.mockClear();
  expect(await search()).toMatchObject({ problems: [{ code: "BLUETOOTH_PERMISSION_DENIED" }] });
  expect(mockNative.scanBluetooth).not.toHaveBeenCalled();
});

test("Android 11 without the location permission still lists paired printers", async () => {
  onPlatform("android", 30);
  answerPermissions("denied");
  mockNative.scanBluetooth.mockResolvedValue(data([device("XP-420B", "printer", "01")]));
  const result = await search();
  expect(result.printers).toHaveLength(1);
  expect(result.problems).toMatchObject([{ code: "LOCATION_PERMISSION_DENIED" }]);
  expect(mockNative.scanBluetooth).toHaveBeenCalledWith({ durationMs: 0 });
  expect(permission.request).toHaveBeenCalledWith(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
});

test("searching on iPhone never uses Bluetooth", async () => {
  onPlatform("ios");
  mockNative.scanNetwork.mockResolvedValue(error("LOCAL_NETWORK_DENIED"));
  expect(await search()).toMatchObject({ problems: [{ code: "PERMISSION_DENIED" }] });
  expect(mockNative.scanBluetooth).not.toHaveBeenCalled();
  expect(permission.requestMultiple).not.toHaveBeenCalled();
});

test("rejects a stored printer whose address is not local", async () => {
  const selection = await networkPrinter();
  const tampered = { printer: { ...selection.printer, id: "tspl:network:8.8.8.8" as never }, locator: selection.locator.replace("192.168.1.50", "8.8.8.8") as never };
  expect(parseTsplSelection(tampered)).toBeNull();
  expect(tsplAdapter.validateSelection(tampered)).toMatchObject({ success: false });
});

test("has a paper only for dispatch labels", () => {
  expect(tsplAdapter.paperFor("dispatch")).toEqual({ format: { widthMm: 100, heightMm: 150 }, profile: { widthPx: 800, heightPx: 1200, dpiX: 203.2, dpiY: 203.2 } });
  expect(tsplAdapter.paperFor("product")).toBeNull();
});

/** A Bluetooth printer no other test has reached: the adapter remembers them while the app runs. */
async function unreached(last: string) {
  mockNative.scanBluetooth.mockResolvedValueOnce(data([device("TD402S", "printer", last)]));
  const [selection] = (await search()).printers;
  permission.request.mockClear();
  permission.requestMultiple.mockClear();
  mockNative.scanBluetooth.mockClear();
  return selection;
}

test("asks for the Bluetooth permission and announces the pairing only on the first use of an unpaired printer", async () => {
  onPlatform("android", 31);
  const selection = await unreached("A1");
  const onPairing = jest.fn();
  expect(await tsplAdapter.connect(selection, onPairing)).toEqual(ok(undefined));
  expect(permission.request).toHaveBeenCalledWith(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT);
  expect(mockNative.scanBluetooth).toHaveBeenCalledWith({ durationMs: 0 });
  expect(onPairing).toHaveBeenCalledTimes(1);
  expect(mockNative.open).toHaveBeenCalledWith(expect.any(String), { kind: "bluetooth", address: "AA:BB:CC:DD:EE:A1" }, 40_000);
  expect(mockNative.close).toHaveBeenCalled();
  expect(mockNative.write).not.toHaveBeenCalled();

  mockNative.open.mockClear();
  expect(await tsplAdapter.connect(selection, onPairing)).toEqual(ok(undefined));
  expect(onPairing).toHaveBeenCalledTimes(1);
  expect(mockNative.open).not.toHaveBeenCalled();
});

test("a paired printer connects without announcing a pairing", async () => {
  const selection = await unreached("A2");
  mockNative.scanBluetooth.mockResolvedValue(data([device("TD402S", "printer", "A2")]));
  const onPairing = jest.fn();
  expect(await tsplAdapter.connect(selection, onPairing)).toEqual(ok(undefined));
  expect(onPairing).not.toHaveBeenCalled();
  expect(mockNative.open).not.toHaveBeenCalled();
});

test("a rejected pairing or permission, or Bluetooth switched off, sends nothing and says which of the three it was", async () => {
  const selection = await unreached("A3");
  const connect = () => tsplAdapter.connect(selection, jest.fn());
  mockNative.open.mockResolvedValueOnce(error("CONNECT_FAILED"));
  expect(await connect()).toMatchObject({ success: false, error: { code: "BLUETOOTH_PAIRING_FAILED" } });
  mockNative.scanBluetooth.mockResolvedValueOnce(error("BLUETOOTH_OFF"));
  expect(await connect()).toMatchObject({ success: false, error: { code: "BLUETOOTH_OFF" } });
  mockNative.scanBluetooth.mockResolvedValueOnce(error("PERMISSION_DENIED"));
  expect(await connect()).toMatchObject({ success: false, error: { code: "BLUETOOTH_PERMISSION_DENIED" } });
  answerPermissions("denied");
  mockNative.scanBluetooth.mockClear();
  expect(await connect()).toMatchObject({ success: false, error: { code: "BLUETOOTH_PERMISSION_DENIED" } });
  expect(mockNative.scanBluetooth).not.toHaveBeenCalled();
  expect(mockNative.write).not.toHaveBeenCalled();
});

test("a paired list that cannot be read does not stop the print", async () => {
  const selection = await unreached("A4");
  mockNative.scanBluetooth.mockResolvedValue(error("SCAN_FAILED"));
  const onPairing = jest.fn();
  expect(await tsplAdapter.connect(selection, onPairing)).toEqual(ok(undefined));
  expect(onPairing).not.toHaveBeenCalled();
  expect(mockNative.open).not.toHaveBeenCalled();
});

test("a network printer asks for no permission", async () => {
  const selection = await networkPrinter();
  permission.request.mockClear();
  permission.requestMultiple.mockClear();
  mockNative.scanBluetooth.mockClear();
  expect(await tsplAdapter.connect(selection, jest.fn())).toEqual(ok(undefined));
  expect(permission.request).not.toHaveBeenCalled();
  expect(permission.requestMultiple).not.toHaveBeenCalled();
  expect(mockNative.scanBluetooth).not.toHaveBeenCalled();
  expect(mockNative.open).not.toHaveBeenCalled();
});

test("an iPhone cannot reach a Bluetooth printer", async () => {
  const bluetooth = await bluetoothPrinter();
  const network = await networkPrinter();
  expect([tsplAdapter.canConnect(bluetooth), tsplAdapter.canConnect(network)]).toEqual([true, true]);
  onPlatform("ios");
  expect([tsplAdapter.canConnect(bluetooth), tsplAdapter.canConnect(network)]).toEqual([false, true]);
});
