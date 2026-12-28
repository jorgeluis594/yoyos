import { err, ok } from "@shared/functional";
import type { LocalNetworkAddress } from "@shared/local-network-address";
import type { Result } from "@shared/result";

export const labelPrinterIdentityMaxLength = 64;
export const bluetoothNameMaxLength = 248;
export const bluetoothAddressPattern = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/;

export type PrinterIdentity = Readonly<{ kind: "serial" | "mac"; value: string }>;
export type LabelPrinterConnection =
  | Readonly<{ kind: "wifi"; address: LocalNetworkAddress; identity: PrinterIdentity }>
  | Readonly<{ kind: "network"; address: LocalNetworkAddress }>
  | Readonly<{ kind: "bluetooth"; address: string; name: string | null }>;

/** The printers Yoyos knows, with the connections and models of each. `null`: it reported no model. */
export const knownLabelPrinters = {
  brother: { connections: ["wifi"], models: ["QL-810W"] },
  tspl: { connections: ["network", "bluetooth"], models: ["XP-420B", "TD402S", null] },
} as const satisfies Record<string, Readonly<{ connections: readonly LabelPrinterConnection["kind"][]; models: readonly (string | null)[] }>>;

export type LabelPrinterAdapter = keyof typeof knownLabelPrinters;

/** The printer of a store, as every phone reads it. It is not the phone's own selection, whose locator only an adapter reads. */
export type LabelPrinter = Readonly<{ adapter: LabelPrinterAdapter; model: string | null; connection: LabelPrinterConnection }>;

export type InvalidLabelPrinter = Readonly<{ code: "INVALID_LABEL_PRINTER"; message: string }>;

/** Whether the adapter has that connection and model. */
export function checkLabelPrinter(printer: LabelPrinter): Result<LabelPrinter, InvalidLabelPrinter> {
  const known = Object.hasOwn(knownLabelPrinters, printer.adapter) ? knownLabelPrinters[printer.adapter] : undefined;
  const fits = known !== undefined
    && (known.connections as readonly string[]).includes(printer.connection.kind)
    && (known.models as readonly (string | null)[]).includes(printer.model);
  return fits ? ok(printer) : err({ code: "INVALID_LABEL_PRINTER", message: "Unknown printer, connection or model" });
}
