import { BlockList, isIP } from "node:net";

const reserved = new BlockList();
const v4: ReadonlyArray<readonly [string, number]> = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
// ::ffff:0:0/96 and 64:ff9b::/96 are not listed: their embedded IPv4 address is checked instead.
const v6: ReadonlyArray<readonly [string, number]> = [
  ["::", 96], ["64:ff9b:1::", 48], ["::ffff:0:0:0", 96], ["fec0::", 10], ["::1", 128], ["100::", 64], ["2001::", 32], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
];
for (const [network, prefix] of v4) reserved.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of v6) reserved.addSubnet(network, prefix, "ipv6");

const embeddedIpv4 = new BlockList();
embeddedIpv4.addSubnet("::ffff:0:0", 96, "ipv6");
embeddedIpv4.addSubnet("64:ff9b::", 96, "ipv6");

/** The last 32 bits of an IPv6 address as dotted IPv4 (the address embedded by IPv4-mapped and NAT64 forms). */
function lastFourBytes(address: string): string {
  const groups = new URL(`http://[${address}]/`).hostname.slice(1, -1).split(":");
  const expanded = groups.includes("") ? expandCompressed(groups) : groups;
  const high = parseInt(expanded[6] ?? "0", 16);
  const low = parseInt(expanded[7] ?? "0", 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

function expandCompressed(groups: readonly string[]): string[] {
  const at = groups.indexOf("");
  const head = groups.slice(0, at).filter(Boolean);
  const tail = groups.slice(at).filter(Boolean);
  return [...head, ...Array<string>(8 - head.length - tail.length).fill("0"), ...tail];
}

/** True only for a global unicast address: IPv4 or IPv6 literal that is in none of the reserved ranges. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !reserved.check(address, "ipv4");
  if (family !== 6) return false;
  if (embeddedIpv4.check(address, "ipv6")) return !reserved.check(lastFourBytes(address), "ipv4");
  return !reserved.check(address, "ipv6");
}
