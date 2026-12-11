import { expect, test } from "vitest";
import { isPublicAddress } from "@core/src/shared/images/infrastructure/public-address";

test("accepts public IPv4 and IPv6 addresses", () => {
  for (const address of ["93.184.216.34", "8.8.8.8", "2606:2800:220:1:248:1893:25c8:1946"]) expect(isPublicAddress(address), address).toBe(true);
});

test("refuses reserved IPv4 ranges", () => {
  for (const address of ["0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.0.0.1", "192.0.2.1", "192.88.99.1", "192.168.1.10", "198.18.0.1", "198.51.100.1", "203.0.113.1", "224.0.0.1", "240.0.0.1", "255.255.255.255"]) expect(isPublicAddress(address), address).toBe(false);
});

test("refuses reserved IPv6 ranges", () => {
  for (const address of ["::", "::1", "100::1", "2001::1", "2001:db8::1", "2002::1", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "::127.0.0.1", "::a00:1", "64:ff9b:1::a00:1", "::ffff:0:7f00:1", "fec0::1"]) expect(isPublicAddress(address), address).toBe(false);
});

test("checks IPv4-mapped and NAT64 addresses as IPv4", () => {
  expect(isPublicAddress("::ffff:127.0.0.1")).toBe(false);
  expect(isPublicAddress("::ffff:7f00:1")).toBe(false);
  expect(isPublicAddress("::ffff:93.184.216.34")).toBe(true);
  expect(isPublicAddress("64:ff9b::a00:1")).toBe(false);
  expect(isPublicAddress("64:ff9b::5db8:d822")).toBe(true);
});

test("refuses text that is not an address", () => {
  expect(isPublicAddress("example.com")).toBe(false);
  expect(isPublicAddress("")).toBe(false);
});
