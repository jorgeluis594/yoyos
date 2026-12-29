import { z } from "zod";
import { parseLocalNetworkAddress, type LocalNetworkAddress, type LocalNetworkAddressError } from "@shared/local-network-address";
import type { Result } from "@shared/result";

/** The rule of `shared/`, with the names the phone uses. */
export type LocalPrinterAddress = LocalNetworkAddress;
export type PrinterAddressError = LocalNetworkAddressError;

/** Reads what the seller typed: spaces around it are ignored and a comma counts as a dot. */
export function parseLocalPrinterAddress(text: string): Result<LocalPrinterAddress, PrinterAddressError> {
  return parseLocalNetworkAddress(text.trim().replaceAll(",", "."));
}

/** For a stored address: it must already be written exactly as the parser returns it. */
export const localAddressSchema = z.custom<LocalPrinterAddress>((value) => {
  if (typeof value !== "string") return false;
  const parsed = parseLocalPrinterAddress(value);
  return parsed.success && parsed.data === value;
});
