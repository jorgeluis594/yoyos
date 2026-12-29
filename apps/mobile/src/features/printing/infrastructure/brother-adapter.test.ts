import { err, ok } from "@shared/functional";
import { brotherAdapter, parseBrotherSelection } from "@mobile/features/printing/infrastructure/brother-adapter";

const mockDiscover = jest.fn();
const mockResolve = jest.fn();
const mockSend = jest.fn();
jest.mock("@mobile/modules/brother-printer", () => ({ discoverBrother: (...args: unknown[]) => mockDiscover(...args), resolveBrother: (...args: unknown[]) => mockResolve(...args), sendBrother: (...args: unknown[]) => mockSend(...args) }));

const search = () => brotherAdapter.discover({ inUse: null, onUpdate: () => undefined });

beforeEach(() => { mockDiscover.mockReset(); mockResolve.mockReset(); mockSend.mockReset(); });

test("offers only identified QL-810W devices without duplicates", async () => {
  mockDiscover.mockResolvedValue(ok([
    { model: "QL-810W", ip: "192.168.1.10", serial: "ABC" },
    { model: "QL-810W", ip: "192.168.1.11", serial: "ABC" },
    { model: "QL-820NWB", ip: "192.168.1.13", serial: "OTHER" },
  ]));
  const { printers, problems } = await search();
  expect(problems).toEqual([]);
  expect(printers).toHaveLength(1);
  expect(printers[0].printer.id).toBe("serial:ABC");
  expect(printers[0].printer.displayName).toBe("Brother QL-810W · 192.168.1.11");
  expect(parseBrotherSelection(printers[0])?.lastKnownIp).toBe("192.168.1.11");
  expect(brotherAdapter.describe(printers[0])).toEqual({ model: "Brother QL-810W", connection: { kind: "wifi", address: "192.168.1.11" }, completion: "printed" });
});

test("reports a Brother printer that cannot be identified safely", async () => {
  mockDiscover.mockResolvedValue(ok([{ model: "QL-810W", ip: "192.168.1.12" }, { model: "QL-810W", ip: "192.168.1.13", serial: "ABC" }]));
  const result = await search();
  expect(result.problems).toMatchObject([{ code: "IDENTITY_NOT_REPORTED" }]);
  expect(result.printers.map(({ printer }) => printer.id)).toEqual(["serial:ABC"]);
});

test("reconnects by serial after an IP change and refuses another device at the old IP", async () => {
  mockDiscover.mockResolvedValueOnce(ok([{ model: "QL-810W", ip: "192.168.1.10", serial: "ABC" }]));
  const saved = (await search()).printers[0];
  mockResolve.mockResolvedValueOnce(ok({ model: "QL-810W", ip: "192.168.1.11", serial: "ABC" }));
  const resolved = await brotherAdapter.resolve(saved, "product");
  expect(resolved).toMatchObject({ success: true, data: { profile: { widthPx: 696, heightPx: 271 } } });
  if (resolved.success) {
    expect(parseBrotherSelection(resolved.data.selection)?.lastKnownIp).toBe("192.168.1.11");
    expect(resolved.data.selection.printer.displayName).toBe("Brother QL-810W · 192.168.1.11");
  }
  expect(mockResolve).toHaveBeenCalledWith({ model: "QL-810W", identityKind: "serial", identityValue: "ABC", lastKnownIp: "192.168.1.10" });
  mockResolve.mockResolvedValueOnce(ok({ model: "QL-810W", ip: "192.168.1.10", serial: "OTHER" }));
  expect(await brotherAdapter.resolve(saved, "product")).toMatchObject({ success: false, error: { code: "PRINTER_IDENTITY_MISMATCH" } });
});

test("keeps native uncertainty when sending", async () => {
  mockDiscover.mockResolvedValue(ok([{ model: "QL-810W", ip: "192.168.1.10", serial: "ABC" }]));
  mockResolve.mockResolvedValue(ok({ model: "QL-810W", ip: "192.168.1.10", serial: "ABC" }));
  const { printers } = await search();
  const resolved = await brotherAdapter.resolve(printers[0], "product");
  if (!resolved.success) throw new Error("Expected resolution");
  mockSend.mockResolvedValue(err({ code: "COMMUNICATION_FAILED", message: "Disconnected", outcome: "unknown" }));
  expect(await brotherAdapter.send({ printer: resolved.data, purpose: "product", document: { uri: "file:///label.png", widthPx: 696, heightPx: 271 }, copies: 2 as never })).toMatchObject({ success: false, error: { outcome: "unknown" } });
  expect(mockSend).toHaveBeenCalledWith({ model: "QL-810W", labelSize: "DK-1209", ip: "192.168.1.10", identityKind: "serial", identityValue: "ABC", uri: "file:///label.png", copies: 2 });
});

test("resolves and sends 62 × 100 labels with the DK-11202 paper", async () => {
  mockDiscover.mockResolvedValue(ok([{ model: "QL-810W", ip: "192.168.1.10", serial: "ABC" }]));
  mockResolve.mockResolvedValue(ok({ model: "QL-810W", ip: "192.168.1.10", serial: "ABC" }));
  const { printers } = await search();
  const resolved = await brotherAdapter.resolve(printers[0], "dispatch");
  expect(resolved).toMatchObject({ success: true, data: { profile: { widthPx: 696, heightPx: 1109 } } });
  if (!resolved.success) return;
  mockSend.mockResolvedValue(ok({ confirmation: "sdk" }));
  await brotherAdapter.send({ printer: resolved.data, purpose: "dispatch", document: { uri: "file:///label.png", widthPx: 696, heightPx: 1109 }, copies: 1 as never });
  expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({ labelSize: "DK-11202" }));
  expect(brotherAdapter.paperFor("dispatch")?.format).toEqual({ widthMm: 62, heightMm: 100 });
  expect(brotherAdapter.paperFor("product")?.format).toEqual({ widthMm: 62, heightMm: 29 });
});

test("a network printer asks for no permission", async () => {
  mockDiscover.mockResolvedValue(ok([{ model: "QL-810W", ip: "192.168.1.10", serial: "ABC" }]));
  const [selection] = (await search()).printers;
  expect(brotherAdapter.canConnect(selection)).toBe(true);
  expect(await brotherAdapter.connect(selection, jest.fn())).toEqual(ok(undefined));
  expect(mockResolve).not.toHaveBeenCalled();
});
