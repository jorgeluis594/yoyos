import { z } from "zod";
import { err, ok } from "@shared/functional";
import { checkLabelPrinter, labelPrinterIdentityMaxLength, type LabelPrinter } from "@shared/label-printer";
import { parseLocalNetworkAddress } from "@shared/local-network-address";
import { discoverBrother, resolveBrother, sendBrother, type BrotherDevice } from "@mobile/modules/brother-printer";
import type { DiscoveryProblem, PrinterAdapter } from "@mobile/features/printing/application/contracts";
import type { AdapterId, LabelPaper, LabelPurpose, PrinterId, PrinterLocator, PrinterSelection } from "@mobile/features/printing/domain/printing";

const adapterId = "brother" as AdapterId;
const locatorSchema = z.object({
  version: z.literal(1), adapterId: z.literal("brother"), model: z.literal("QL-810W"),
  identity: z.discriminatedUnion("kind", [z.object({ kind: z.literal("serial"), value: z.string().min(1) }), z.object({ kind: z.literal("mac"), value: z.string().min(1) })]),
  lastKnownIp: z.ipv4(),
});
type Locator = z.infer<typeof locatorSchema>;
// Brother paper id and printable dots at 300 dpi per label (62 × 100 = DK-11202).
const rolls = {
  dispatch: { labelSize: "DK-11202", paper: { format: { widthMm: 62, heightMm: 100 }, profile: { widthPx: 696, heightPx: 1109, dpiX: 300, dpiY: 300 } } },
  product: { labelSize: "DK-1209", paper: { format: { widthMm: 62, heightMm: 29 }, profile: { widthPx: 696, heightPx: 271, dpiX: 300, dpiY: 300 } } },
} as const satisfies Record<LabelPurpose, Readonly<{ labelSize: string; paper: LabelPaper }>>;
const idFor = (identity: Locator["identity"]) => `${identity.kind}:${identity.value}` as PrinterId;
const identityFor = (device: Pick<BrotherDevice, "serial" | "mac">): Locator["identity"] | null => device.serial
  ? { kind: "serial", value: device.serial }
  : device.mac ? { kind: "mac", value: device.mac.toUpperCase() } : null;
const sameIdentity = (device: BrotherDevice, identity: Locator["identity"]) => identity.kind === "serial"
  ? device.serial === identity.value
  : device.mac?.toUpperCase() === identity.value;

function selectionFor(device: Pick<BrotherDevice, "model" | "ip" | "serial" | "mac">): PrinterSelection | null {
  if (device.model !== "QL-810W") return null;
  const identity = identityFor(device);
  if (!identity) return null;
  const locator: Locator = { version: 1, adapterId: "brother", model: "QL-810W", identity, lastKnownIp: device.ip };
  return { printer: { id: idFor(identity), adapterId, displayName: `Brother QL-810W · ${device.ip}`, model: "QL-810W" }, locator: JSON.stringify(locator) as PrinterLocator };
}

export function parseBrotherSelection(selection: Readonly<{ printer: Readonly<{ id: string; adapterId: string; model: string }>; locator: string }>): Locator | null {
  if (selection.printer.adapterId !== adapterId || selection.printer.model !== "QL-810W" || typeof selection.locator !== "string") return null;
  let value: unknown;
  try { value = JSON.parse(selection.locator); } catch { return null; }
  const parsed = locatorSchema.safeParse(value);
  return parsed.success && selection.printer.id === idFor(parsed.data.identity) ? parsed.data : null;
}

export const brotherAdapter: PrinterAdapter = {
  id: adapterId,
  maxCopies: 99,
  reservesToPrepare: false,
  describe(selection) {
    const locator = parseBrotherSelection(selection);
    return { model: "Brother QL-810W", connection: { kind: "wifi", address: locator?.lastKnownIp ?? "" }, completion: "printed" };
  },
  paperFor: (purpose) => rolls[purpose].paper,
  toLabelPrinter(selection) {
    const locator = parseBrotherSelection(selection);
    if (!locator || locator.identity.value.length > labelPrinterIdentityMaxLength) return null;
    const address = parseLocalNetworkAddress(locator.lastKnownIp);
    if (!address.success) return null;
    return { adapter: "brother", model: locator.model, connection: { kind: "wifi", address: address.data, identity: locator.identity } };
  },
  fromLabelPrinter(printer: LabelPrinter) {
    const { connection } = printer;
    if (printer.adapter !== "brother" || connection.kind !== "wifi" || !checkLabelPrinter(printer).success) return null;
    const { kind, value } = connection.identity;
    return selectionFor({ model: "QL-810W", ip: connection.address, serial: kind === "serial" ? value : undefined, mac: kind === "mac" ? value : undefined });
  },
  async prepare(selection) {
    return ok(selection);
  },
  canConnect: () => true,
  async connect() {
    return ok(undefined);
  },
  validateSelection(selection) {
    return parseBrotherSelection(selection) ? ok(undefined) : err({ code: "PRINTER_IDENTITY_MISMATCH", message: "Printer identity is invalid" });
  },
  async discover() {
    const result = await discoverBrother();
    if (!result.success) return { printers: [], problems: [result.error] };
    const unique = new Map<PrinterId, PrinterSelection>();
    const problems: DiscoveryProblem[] = result.data.some((device) => device.model === "QL-810W" && !identityFor(device))
      ? [{ code: "IDENTITY_NOT_REPORTED", message: "Printer did not report a serial number or MAC address" }] : [];
    for (const device of result.data) {
      const selection = selectionFor(device);
      if (selection) unique.set(selection.printer.id, selection);
    }
    return { printers: [...unique.values()], problems };
  },
  async resolve(selection, purpose) {
    const locator = parseBrotherSelection(selection);
    if (!locator) return err({ code: "PRINTER_IDENTITY_MISMATCH", message: "Saved printer identity is invalid" });
    const found = await resolveBrother({ model: "QL-810W", identityKind: locator.identity.kind, identityValue: locator.identity.value, lastKnownIp: locator.lastKnownIp });
    if (!found.success) return err({ code: found.error.code === "DISCOVERY_FAILED" ? "CONNECTION_FAILED" : found.error.code, message: found.error.message });
    if (found.data.model !== "QL-810W" || !sameIdentity(found.data, locator.identity))
      return err({ code: "PRINTER_IDENTITY_MISMATCH", message: "Selected printer could not be verified" });
    const refreshed = selectionFor(found.data);
    if (!refreshed) return err({ code: "PRINTER_IDENTITY_MISMATCH", message: "Selected printer has no stable identity" });
    return ok({ selection: refreshed, profile: rolls[purpose].paper.profile });
  },
  async send({ printer, purpose, document, copies }) {
    const locator = parseBrotherSelection(printer.selection);
    if (!locator) return err({ code: "PRINTER_REJECTED", message: "Printer identity is invalid", outcome: "not-sent" });
    return sendBrother({ model: "QL-810W", labelSize: rolls[purpose].labelSize, ip: locator.lastKnownIp, identityKind: locator.identity.kind, identityValue: locator.identity.value, uri: document.uri, copies });
  },
};
