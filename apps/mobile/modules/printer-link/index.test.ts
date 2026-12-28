const mockNative = { scanNetwork: jest.fn(), scanBluetooth: jest.fn(), open: jest.fn(), exchange: jest.fn(), write: jest.fn(), finish: jest.fn(), close: jest.fn() };
let mockModule: typeof mockNative | null = mockNative;
jest.mock("expo", () => ({ requireOptionalNativeModule: () => mockModule }));

import { close, exchange, finish, open, scanBluetooth, scanNetwork, write } from "@mobile/modules/printer-link";

const bytes = new Uint8Array([1, 2]);
const target = { kind: "network", host: "192.168.1.50", port: 9100 } as const;

beforeEach(() => { mockModule = mockNative; for (const call of Object.values(mockNative)) call.mockReset(); });

test.each([
  ["a reply of another shape", () => mockNative.write.mockResolvedValue({ status: "queued" })],
  ["a rejected call", () => mockNative.write.mockRejectedValue(new Error("native"))],
])("%s to a write is uncertain", async (_name, arrange) => {
  arrange();
  expect(await write("a", bytes, 1000)).toMatchObject({ success: false, error: { code: "CONNECTION_LOST", started: true } });
});

test("an unavailable module fails without sending", async () => {
  mockModule = null;
  expect(await open("a", target, 1000)).toMatchObject({ success: false, error: { code: "CONNECT_FAILED" } });
  expect(await write("a", bytes, 1000)).toMatchObject({ success: false, error: { started: false } });
  expect(await scanNetwork({ port: 9100, skipHosts: [], connectTimeoutMs: 1, timeoutMs: 1 })).toMatchObject({ success: false, error: { code: "SCAN_FAILED" } });
  expect(await scanBluetooth({ durationMs: 0 })).toMatchObject({ success: false, error: { code: "UNAVAILABLE" } });
  expect(await finish("a", 1000)).toMatchObject({ success: false });
  await expect(close("a")).resolves.toBeUndefined();
});

test("after an exchange without reply, a later exchange on that connection sends nothing and returns nothing", async () => {
  mockNative.exchange.mockResolvedValueOnce({ status: "ok", data: new Uint8Array() });
  await exchange("silent", bytes, 100);
  mockNative.exchange.mockResolvedValue({ status: "ok", data: new Uint8Array([4]) });
  expect(await exchange("silent", bytes, 100)).toEqual({ success: true, data: new Uint8Array() });
  expect(mockNative.exchange).toHaveBeenCalledTimes(1);
  expect(await exchange("other", bytes, 100)).toEqual({ success: true, data: new Uint8Array([4]) });
  await close("silent");
  expect(await exchange("silent", bytes, 100)).toEqual({ success: true, data: new Uint8Array([4]) });
});

test("after a lost exchange, later ones keep reporting the loss and send nothing", async () => {
  mockNative.exchange.mockResolvedValueOnce({ status: "error", code: "CONNECTION_LOST" });
  expect(await exchange("lost", bytes, 100)).toMatchObject({ success: false, error: { code: "CONNECTION_LOST" } });
  expect(await exchange("lost", bytes, 100)).toMatchObject({ success: false, error: { code: "CONNECTION_LOST" } });
  expect(mockNative.exchange).toHaveBeenCalledTimes(1);
  await close("lost");
  mockNative.exchange.mockResolvedValue({ status: "ok", data: new Uint8Array([4]) });
  expect(await exchange("lost", bytes, 100)).toMatchObject({ success: true });
});

test.each([
  ["write", () => { mockNative.write.mockResolvedValue({ status: "error", code: "CONNECTION_LOST", started: true }); return write("gone", bytes, 100); }],
  ["finish", () => { mockNative.finish.mockResolvedValue({ status: "error", code: "CONNECTION_LOST" }); return finish("gone", 100); }],
])("a silent connection lost by %s no longer looks like a silent printer", async (_name, lose) => {
  await close("gone");
  mockNative.exchange.mockResolvedValueOnce({ status: "ok", data: new Uint8Array() });
  await exchange("gone", bytes, 100);
  await lose();
  expect(await exchange("gone", bytes, 100)).toMatchObject({ success: false, error: { code: "CONNECTION_LOST" } });
  expect(mockNative.exchange).toHaveBeenCalledTimes(1);
});

test("a successful open needs no data", async () => {
  mockNative.open.mockResolvedValue({ status: "ok" });
  expect(await open("a", target, 1000)).toEqual({ success: true, data: undefined });
});

test("validates what a search reports", async () => {
  mockNative.scanNetwork.mockResolvedValue({ status: "ok", data: [{ host: "nowhere" }] });
  expect(await scanNetwork({ port: 9100, skipHosts: [], connectTimeoutMs: 1, timeoutMs: 1 })).toMatchObject({ success: false, error: { code: "SCAN_FAILED" } });
  mockNative.scanBluetooth.mockResolvedValue({ status: "error", code: "BLUETOOTH_OFF" });
  expect(await scanBluetooth({ durationMs: 0 })).toMatchObject({ success: false, error: { code: "BLUETOOTH_OFF" } });
  mockNative.finish.mockResolvedValue({ status: "ok", data: { delivered: true } });
  expect(await finish("a", 1000)).toEqual({ success: true, data: { delivered: true } });
});
