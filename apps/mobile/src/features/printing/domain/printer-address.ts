import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

/** An IPv4 address of a home or shop network, so a label never goes to a public one. */
export type LocalPrinterAddress = string & { readonly __brand: "LocalPrinterAddress" };
export type PrinterAddressError = Readonly<{ code: "INVALID_ADDRESS" | "NOT_LOCAL_ADDRESS"; message: string }>;

const octet = "(0|[1-9]\\d{0,2})";
const ipv4 = new RegExp(`^${octet}\\.${octet}\\.${octet}\\.${octet}$`);

/** Reads what the seller typed: spaces around it are ignored and a comma counts as a dot. */
export function parseLocalPrinterAddress(text: string): Result<LocalPrinterAddress, PrinterAddressError> {
  const address = text.trim().replaceAll(",", ".");
  const octets = ipv4.exec(address)?.slice(1).map(Number);
  if (!octets || octets.some((value) => value > 255)) return err({ code: "INVALID_ADDRESS", message: "Not an IPv4 address" });
  const [first, second] = octets;
  const local = first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
  return local ? ok(address as LocalPrinterAddress) : err({ code: "NOT_LOCAL_ADDRESS", message: "Address is not in a local network" });
}

/** For a stored address: it must already be written exactly as the parser returns it. */
export const localAddressSchema = z.custom<LocalPrinterAddress>((value) => {
  if (typeof value !== "string") return false;
  const parsed = parseLocalPrinterAddress(value);
  return parsed.success && parsed.data === value;
});
