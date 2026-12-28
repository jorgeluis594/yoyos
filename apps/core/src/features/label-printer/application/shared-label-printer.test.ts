import { expect, test } from "vitest";
import { checkLabelPrinter, type LabelPrinter } from "@shared/label-printer";
import { parseLocalNetworkAddress, type LocalNetworkAddress } from "@shared/local-network-address";

test("accepts the three private IPv4 ranges and refuses public, loopback, link-local and malformed addresses", () => {
  for (const text of ["10.0.0.1", "10.255.255.254", "172.16.0.1", "172.31.255.254", "192.168.0.1", "192.168.1.50"])
    expect(parseLocalNetworkAddress(text)).toEqual({ success: true, data: text });
  for (const text of ["8.8.8.8", "172.15.0.1", "172.32.0.1", "192.169.0.1", "127.0.0.1", "169.254.1.1"])
    expect(parseLocalNetworkAddress(text)).toMatchObject({ success: false, error: { code: "NOT_LOCAL_ADDRESS" } });
  for (const text of ["192.168.1", "192.168.1.256", "192.168.01.5", " 192.168.1.50", "192,168,1,50", "printer", ""])
    expect(parseLocalNetworkAddress(text)).toMatchObject({ success: false, error: { code: "INVALID_ADDRESS" } });
});

test("refuses a printer whose connection or model does not belong to its adapter", () => {
  const address = "192.168.1.50" as LocalNetworkAddress;
  const identity = { kind: "serial", value: "A1" } as const;
  const network = { kind: "network", address } as const;
  const wifi = { kind: "wifi", address, identity } as const;
  const valid: LabelPrinter[] = [
    { adapter: "brother", model: "QL-810W", connection: wifi },
    { adapter: "tspl", model: null, connection: network },
    { adapter: "tspl", model: "TD402S", connection: { kind: "bluetooth", address: "AA:BB:CC:DD:EE:FF", name: null } },
  ];
  for (const printer of valid) expect(checkLabelPrinter(printer).success).toBe(true);
  const invalid: LabelPrinter[] = [
    { adapter: "brother", model: "QL-810W", connection: network },
    { adapter: "brother", model: null, connection: wifi },
    { adapter: "tspl", model: "XP-420B", connection: wifi },
    { adapter: "tspl", model: "QL-810W", connection: network },
    { adapter: "zebra" as LabelPrinter["adapter"], model: null, connection: network },
  ];
  for (const printer of invalid)
    expect(checkLabelPrinter(printer)).toMatchObject({ success: false, error: { code: "INVALID_LABEL_PRINTER" } });
});
