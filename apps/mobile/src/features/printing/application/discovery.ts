import type { DiscoveryProblem, PrinterAdapter, PrinterDiscovery } from "@mobile/features/printing/application/contracts";
import type { PrinterDescription, PrinterSelection } from "@mobile/features/printing/domain/printing";

export type AdapterDiscovery = Readonly<{ adapter: PrinterAdapter; discovery: PrinterDiscovery }>;

const bluetoothFirst: readonly DiscoveryProblem["code"][] = ["BLUETOOTH_PERMISSION_DENIED", "LOCATION_PERMISSION_DENIED", "BLUETOOTH_OFF"];
const rank = (problem: DiscoveryProblem) => {
  const index = bluetoothFirst.indexOf(problem.code);
  return index < 0 ? bluetoothFirst.length : index;
};

type Candidate = Readonly<{ selection: PrinterSelection; description: PrinterDescription }>;

/** One list out of what every adapter found so far. */
export function mergeDiscoveries(results: readonly AdapterDiscovery[], saved: Candidate | null): PrinterDiscovery {
  const candidates = new Map<string, Candidate>();
  for (const { adapter, discovery } of results) {
    for (const selection of discovery.printers) {
      if (candidates.has(selection.printer.id)) continue;
      const found = { selection, description: adapter.describe(selection) };
      // A search reports no model; the saved printer keeps the one it reported when it was chosen.
      const remembered = saved?.selection.printer.id === selection.printer.id && !found.description.model && saved.description.model;
      candidates.set(selection.printer.id, remembered ? saved : found);
    }
  }
  // A Brother also answers on the network port of the new printers: it stays listed once, as Brother.
  const wifiAddresses = new Set([...candidates.values(), ...(saved ? [saved] : [])]
    .flatMap(({ description: { connection } }) => (connection.kind === "wifi" ? [connection.address] : [])));
  const printers = [...candidates.values()]
    .filter(({ description: { connection } }) => connection.kind !== "network" || !wifiAddresses.has(connection.address))
    .map(({ selection }) => selection);

  // A missing Wi-Fi also makes the other searches fail: it is reported once, as its cause.
  const withoutNetwork = results.filter(({ discovery }) => discovery.problems.some(({ code }) => code === "NO_LOCAL_NETWORK"));
  const problems = new Map<DiscoveryProblem["code"], DiscoveryProblem>();
  for (const result of results) {
    for (const problem of result.discovery.problems) {
      if (problem.code === "DISCOVERY_FAILED" && withoutNetwork.length && !withoutNetwork.includes(result)) continue;
      if (!problems.has(problem.code)) problems.set(problem.code, problem);
    }
  }
  return { printers, problems: [...problems.values()].sort((a, b) => rank(a) - rank(b)) };
}
