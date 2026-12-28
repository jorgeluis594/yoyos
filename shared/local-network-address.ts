import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

/** An IPv4 address of a home or shop network, so a label never goes to a public one. */
export type LocalNetworkAddress = string & { readonly __brand: "LocalNetworkAddress" };
export type LocalNetworkAddressError = Readonly<{ code: "INVALID_ADDRESS" | "NOT_LOCAL_ADDRESS"; message: string }>;

const octet = "(0|[1-9]\\d{0,2})";
const ipv4 = new RegExp(`^${octet}\\.${octet}\\.${octet}\\.${octet}$`);

/** Accepts only the canonical form, inside 10.0.0.0/8, 172.16.0.0/12 or 192.168.0.0/16. */
export function parseLocalNetworkAddress(text: string): Result<LocalNetworkAddress, LocalNetworkAddressError> {
  const octets = ipv4.exec(text)?.slice(1).map(Number);
  if (!octets || octets.some((value) => value > 255)) return err({ code: "INVALID_ADDRESS", message: "Not an IPv4 address" });
  const [first, second] = octets;
  const local = first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
  return local ? ok(text as LocalNetworkAddress) : err({ code: "NOT_LOCAL_ADDRESS", message: "Address is not in a local network" });
}
