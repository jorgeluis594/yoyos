import { localAddressSchema, parseLocalPrinterAddress } from "@mobile/features/printing/domain/printer-address";
import { createPrinterPreference } from "@mobile/features/printing/infrastructure/printer-preference";

test("accepts 192.168.1.50 and 192,168,1,50 as the same local address", () => {
  for (const text of ["192.168.1.50", " 192,168,1,50 "]) expect(parseLocalPrinterAddress(text)).toEqual({ success: true, data: "192.168.1.50" });
  for (const text of ["10.0.0.1", "172.16.0.1", "172.31.255.254"]) expect(parseLocalPrinterAddress(text).success).toBe(true);
});

test("rejects 192.168.1 as invalid and 8.8.8.8 as not local", () => {
  for (const text of ["192.168.1", "192.168.1.256", "192.168.01.5", "printer", ""])
    expect(parseLocalPrinterAddress(text)).toMatchObject({ success: false, error: { code: "INVALID_ADDRESS" } });
  for (const text of ["8.8.8.8", "172.15.0.1", "172.32.0.1", "192.169.0.1", "127.0.0.1"])
    expect(parseLocalPrinterAddress(text)).toMatchObject({ success: false, error: { code: "NOT_LOCAL_ADDRESS" } });
});

test("rejects a stored printer whose address is not local", async () => {
  const stored = (address: string) => JSON.stringify({ version: 1, printer: { id: `p:${address}`, adapterId: "p", displayName: "P", model: "unknown" }, locator: address });
  const read = (address: string) => createPrinterPreference({ getItemAsync: async () => stored(address), setItemAsync: async () => undefined },
    ({ locator }) => localAddressSchema.safeParse(locator).success).read();
  expect(await read("192.168.1.50")).toMatchObject({ success: true });
  for (const address of ["8.8.8.8", "192,168,1,50"]) expect(await read(address)).toMatchObject({ success: false, error: { code: "INVALID_PREFERENCE" } });
});
