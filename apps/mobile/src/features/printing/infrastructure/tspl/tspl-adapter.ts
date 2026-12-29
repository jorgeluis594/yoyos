import { randomUUID } from "expo-crypto";
import { Platform } from "react-native";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import { bluetoothAddressPattern, bluetoothNameMaxLength, checkLabelPrinter, type LabelPrinter } from "@shared/label-printer";
import { parseLocalNetworkAddress } from "@shared/local-network-address";
import type { Result } from "@shared/result";
import { close, exchange, finish, open, scanBluetooth, scanNetwork, write, type BluetoothDevice, type LinkTarget } from "@mobile/modules/printer-link";
import type { DiscoveryProblem, PrinterAdapter, SendError } from "@mobile/features/printing/application/contracts";
import { localAddressSchema, parseLocalPrinterAddress, type LocalPrinterAddress } from "@mobile/features/printing/domain/printer-address";
import type { AdapterId, LabelPaper, PrinterId, PrinterLocator, PrinterSelection, PrintReceipt } from "@mobile/features/printing/domain/printing";
import { parseBrotherSelection } from "@mobile/features/printing/infrastructure/brother-adapter";
import { canConnectBluetooth, requestBluetoothAccess, requestBluetoothConnect } from "@mobile/features/printing/infrastructure/tspl/bluetooth-access";
import { readLabelPixels } from "@mobile/features/printing/infrastructure/tspl/label-pixels";
import { encodeLabelJob, modelIn, modelQuery, parseModel, parseStatus, statusQuery, type TsplModel } from "@mobile/features/printing/infrastructure/tspl/tspl-protocol";

/** One adapter for the Xprinter XP-420B and the TPL TD402S: there is no branch per model. */
const adapterId = "tspl" as AdapterId;
const port = 9100;
// Initial values, to be adjusted with a physical printer.
const timeouts = {
  open: { network: 5_000, bluetooth: 10_000 },
  // Choosing over Bluetooth leaves time to answer the pairing dialog.
  pairing: 40_000,
  // Opening, status and model of a chosen network printer share it.
  checkFound: 2_000,
  query: 2_000,
  statusBefore: { network: 1_500, bluetooth: 2_000 },
  write: 60_000,
  // The last bytes may still be queued when the write returns.
  statusAfter: { network: 10_000, bluetooth: 20_000 },
  finish: 6_000,
  scanConnect: 700,
  scan: 10_000,
  bluetoothSearch: 8_000,
} as const;
const dispatchPaper: LabelPaper = { format: { widthMm: 100, heightMm: 150 }, profile: { widthPx: 800, heightPx: 1200, dpiX: 203.2, dpiY: 203.2 } };
const brands: Record<TsplModel, string> = { "XP-420B": "Xprinter XP-420B", TD402S: "TPL TD402S" };

const bluetoothAddressSchema = z.string().regex(/^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/i);
const locatorSchema = z.object({
  version: z.literal(1), adapterId: z.literal("tspl"), model: z.enum(["XP-420B", "TD402S"]).nullable(),
  connection: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("network"), address: localAddressSchema }),
    z.object({ kind: z.literal("bluetooth"), address: bluetoothAddressSchema, name: z.string().nullable() }),
  ]),
});
type Locator = z.infer<typeof locatorSchema>;
type Connection = Locator["connection"];

const idFor = ({ kind, address }: Connection) => `tspl:${kind}:${address}` as PrinterId;
const targetOf = (connection: Connection): LinkTarget => connection.kind === "network"
  ? { kind: "network", host: connection.address, port }
  : { kind: "bluetooth", address: connection.address };

function selectionFor(connection: Connection, model: TsplModel | null): PrinterSelection {
  const locator: Locator = { version: 1, adapterId: "tspl", model, connection };
  // The stored format admits no empty text; without a model these two are placeholders that no screen shows.
  return { printer: { id: idFor(connection), adapterId, displayName: model ? brands[model] : "TSPL", model: model ?? "unknown" }, locator: JSON.stringify(locator) as PrinterLocator };
}

export function parseTsplSelection(selection: Readonly<{ printer: Readonly<{ id: string; adapterId: string }>; locator: string }>): Locator | null {
  if (selection.printer.adapterId !== adapterId) return null;
  let value: unknown;
  try { value = JSON.parse(selection.locator); } catch { return null; }
  const parsed = locatorSchema.safeParse(value);
  return parsed.success && selection.printer.id === idFor(parsed.data.connection) ? parsed.data : null;
}

/** Bluetooth addresses reached in this run of the app: some printers connect without ever showing as paired. */
const reached = new Set<string>();

/** Runs on a connection of its own, with a new id, and always closes it. */
async function connected<T>(connection: Connection, timeoutMs: number, run: (id: string) => Promise<T>) {
  const id = randomUUID();
  try {
    const opened = await open(id, targetOf(connection), timeoutMs);
    if (!opened.success) return opened;
    if (connection.kind === "bluetooth") reached.add(connection.address.toUpperCase());
    return ok(await run(id));
  } finally {
    await close(id);
  }
}

/** The model is asked only after the status was answered: a device that does not speak TSPL could print the query. */
async function askModel(id: string, replyTimeoutMs: () => number): Promise<TsplModel | null> {
  const limit = replyTimeoutMs();
  if (limit <= 0) return null;
  const status = await exchange(id, statusQuery, limit);
  if (!status.success || !parseStatus(status.data)) return null;
  const remaining = replyTimeoutMs();
  if (remaining <= 0) return null;
  const reply = await exchange(id, modelQuery, remaining);
  return reply.success ? parseModel(reply.data) : null;
}

const queryLimit = () => timeouts.query;
/** What is left of one limit shared by several steps. */
const deadline = (limitMs: number) => {
  const end = Date.now() + limitMs;
  return () => Math.max(0, end - Date.now());
};

const failed = (code: SendError["code"], message: string, outcome: SendError["outcome"]) => err<SendError>({ code, message, outcome });
// Only once the label started to leave, so it is always uncertain.
const lost = () => failed("CONNECTION_LOST", "The connection with the printer was lost", "unknown");
const unconfirmed = () => failed("DELIVERY_UNCONFIRMED", "The printer did not confirm that it received the label", "unknown");
const delivered = ok<PrintReceipt>({ confirmation: "delivered" });

/** Sends one label over an open connection and looks for a sign that the printer received it. */
/** No byte of the label left: the same reason as a printer that could not be reached. */
const unreached = (kind: Connection["kind"], message: string) =>
  failed(kind === "network" ? "PRINTER_NOT_RESPONDING" : "BLUETOOTH_CONNECTION_FAILED", message, "not-sent");

async function deliver(id: string, kind: Connection["kind"], job: Uint8Array): Promise<Result<PrintReceipt, SendError>> {
  const before = await exchange(id, statusQuery, timeouts.statusBefore[kind]);
  if (!before.success) return unreached(kind, before.error.message);
  const status = parseStatus(before.data);
  if (status?.coverOpen) return failed("COVER_OPEN", "The printer cover is open", "not-sent");
  if (status?.noLabels) return failed("PAPER_EMPTY", "The printer has no labels", "not-sent");
  const written = await write(id, job, timeouts.write);
  if (!written.success) return written.error.started ? lost() : unreached(kind, written.error.message);
  if (status) {
    // The connection keeps the order, so this reply comes after the last byte of the label.
    const after = await exchange(id, statusQuery, timeouts.statusAfter[kind]);
    if (!after.success) return lost();
    return parseStatus(after.data) ? delivered : unconfirmed();
  }
  // A silent printer: whatever arrives now may be the late reply to the first question.
  const finished = await finish(id, timeouts.finish);
  if (!finished.success) return lost();
  // Over Bluetooth the end of the write only proves that the phone accepted the bytes.
  return kind === "network" && finished.data.delivered ? delivered : unconfirmed();
}

const scanProblems: Record<"NO_LOCAL_NETWORK" | "LOCAL_NETWORK_DENIED" | "SCAN_FAILED", DiscoveryProblem["code"]> =
  { NO_LOCAL_NETWORK: "NO_LOCAL_NETWORK", LOCAL_NETWORK_DENIED: "PERMISSION_DENIED", SCAN_FAILED: "DISCOVERY_FAILED" };

/** Lists what has a recognized name, is a printer, or has a name and no known class; the rest is hidden. */
function bluetoothSelection({ address, name, category }: BluetoothDevice): PrinterSelection | null {
  if (!bluetoothAddressSchema.safeParse(address).success) return null;
  const model = name ? modelIn(name) : null;
  if (!model && category !== "printer" && !(category === "unknown" && name)) return null;
  return selectionFor({ kind: "bluetooth", address, name }, model);
}

export const tsplAdapter: PrinterAdapter = {
  id: adapterId,
  maxCopies: 99,
  reservesToPrepare: true,
  validateSelection(selection) {
    return parseTsplSelection(selection) ? ok(undefined) : err({ code: "PRINTER_IDENTITY_MISMATCH", message: "Printer identity is invalid" });
  },
  describe(selection) {
    const locator = parseTsplSelection(selection);
    return { model: locator?.model ? brands[locator.model] : null, connection: locator?.connection ?? { kind: "network", address: "" }, completion: "sent" };
  },
  paperFor: (purpose) => purpose === "dispatch" ? dispatchPaper : null,
  toLabelPrinter(selection) {
    const locator = parseTsplSelection(selection);
    if (!locator) return null;
    const { connection, model } = locator;
    if (connection.kind === "bluetooth") {
      const address = connection.address.toUpperCase();
      return bluetoothAddressPattern.test(address)
        ? { adapter: "tspl", model, connection: { kind: "bluetooth", address, name: connection.name?.slice(0, bluetoothNameMaxLength) ?? null } } : null;
    }
    const address = parseLocalNetworkAddress(connection.address);
    return address.success ? { adapter: "tspl", model, connection: { kind: "network", address: address.data } } : null;
  },
  fromLabelPrinter(printer: LabelPrinter) {
    const { connection } = printer;
    if (printer.adapter !== "tspl" || connection.kind === "wifi" || !checkLabelPrinter(printer).success) return null;
    return selectionFor(connection.kind === "network" ? { kind: "network", address: connection.address }
      : { kind: "bluetooth", address: connection.address, name: connection.name }, printer.model as TsplModel | null);
  },
  async discover({ inUse, onUpdate }) {
    const printers = new Map<PrinterId, PrinterSelection>();
    const problems: DiscoveryProblem[] = [];
    const add = (selection: PrinterSelection) => { if (!printers.has(selection.printer.id)) printers.set(selection.printer.id, selection); };
    const found = () => ({ printers: [...printers.values()], problems: [...problems] });

    // The printer of the print in progress is listed from its saved data, without connecting to it.
    const current = inUse && parseTsplSelection(inUse);
    if (inUse && current) add(inUse);
    const busyHost = current ? (current.connection.kind === "network" ? current.connection.address : null)
      : inUse && parseBrotherSelection(inUse)?.lastKnownIp;

    const searchNetwork = async () => {
      const result = await scanNetwork({ port, skipHosts: busyHost ? [busyHost] : [], connectTimeoutMs: timeouts.scanConnect, timeoutMs: timeouts.scan });
      if (!result.success) {
        problems.push({ code: scanProblems[result.error.code], message: result.error.message });
        return;
      }
      for (const { host } of result.data) {
        const address = parseLocalPrinterAddress(host);
        if (address.success) add(selectionFor({ kind: "network", address: address.data }, null));
      }
    };
    const searchBluetooth = async () => {
      const access = await requestBluetoothAccess();
      if (access.problem) problems.push(access.problem);
      if (!access.scan) return;
      // A Bluetooth search slows an open connection.
      const pairedOnly = access.pairedOnly || current?.connection.kind === "bluetooth";
      const list = (devices: readonly BluetoothDevice[]) => {
        for (const device of devices) {
          const selection = bluetoothSelection(device);
          if (selection) add(selection);
        }
      };
      const result = await scanBluetooth({ durationMs: pairedOnly ? 0 : timeouts.bluetoothSearch });
      if (result.success) return list(result.data);
      const { code, message } = result.error;
      // A search that failed still leaves the paired printers to list.
      if (code === "SCAN_FAILED" && !pairedOnly) {
        const paired = await scanBluetooth({ durationMs: 0 });
        if (paired.success) list(paired.data);
      }
      // A phone without Bluetooth has nothing to report.
      if (code === "UNAVAILABLE") return;
      problems.push({ code: code === "BLUETOOTH_OFF" ? "BLUETOOTH_OFF" : code === "PERMISSION_DENIED" ? "BLUETOOTH_PERMISSION_DENIED" : "DISCOVERY_FAILED", message });
    };

    const sources = Platform.OS === "android" ? [searchNetwork, searchBluetooth] : [searchNetwork];
    await Promise.all(sources.map(async (search) => {
      await search();
      onUpdate(found());
    }));
    return found();
  },
  async locate(address: LocalPrinterAddress) {
    const connection: Connection = { kind: "network", address };
    const asked = await connected(connection, timeouts.open.network, (id) => askModel(id, queryLimit));
    return asked.success ? ok(selectionFor(connection, asked.data)) : err({ code: "PRINTER_NOT_RESPONDING", message: "No printer responds at that address" });
  },
  async prepare(selection) {
    const locator = parseTsplSelection(selection);
    if (!locator) return err({ code: "PRINTING_UNAVAILABLE", message: "Printer identity is invalid" });
    const { connection, model } = locator;
    const withModel = (answered: TsplModel | null) => ok(answered ? selectionFor(connection, answered) : selection);
    if (connection.kind === "network") {
      const remaining = deadline(timeouts.checkFound);
      const asked = await connected(connection, timeouts.checkFound, (id) => askModel(id, remaining));
      // It was found or answered a moment ago: a failure here does not reject it.
      return withModel(asked.success ? asked.data : null);
    }
    const denied = () => err({ code: "BLUETOOTH_PERMISSION_DENIED" as const, message: "Bluetooth permission was denied" });
    if (!(await canConnectBluetooth())) return denied();
    // Opening makes Android show its pairing dialog.
    const asked = await connected(connection, timeouts.pairing, async (id) => model ? null : askModel(id, queryLimit));
    if (asked.success) return withModel(asked.data);
    return asked.error.code === "PERMISSION_DENIED" ? denied() : err({ code: "BLUETOOTH_CONNECTION_FAILED", message: asked.error.message });
  },
  canConnect(selection) {
    const connection = parseTsplSelection(selection)?.connection;
    return connection?.kind === "network" || (connection?.kind === "bluetooth" && Platform.OS === "android");
  },
  async connect(selection, onPairing) {
    const connection = parseTsplSelection(selection)?.connection;
    // A network printer needs nothing, and a bad selection is told by the label itself.
    if (connection?.kind !== "bluetooth") return ok(undefined);
    const denied = () => err({ code: "BLUETOOTH_PERMISSION_DENIED" as const, message: "Bluetooth permission was denied" });
    if (!(await requestBluetoothConnect())) return denied();
    const paired = await scanBluetooth({ durationMs: 0 });
    if (!paired.success) {
      if (paired.error.code === "BLUETOOTH_OFF") return err({ code: "BLUETOOTH_OFF", message: paired.error.message });
      // Any other failure to read the list leaves the label's own connection to decide.
      return paired.error.code === "PERMISSION_DENIED" ? denied() : ok(undefined);
    }
    const address = connection.address.toUpperCase();
    if (reached.has(address) || paired.data.some((device) => device.address.toUpperCase() === address)) return ok(undefined);
    onPairing();
    // Opening makes Android show its pairing dialog.
    const opened = await connected(connection, timeouts.pairing, async () => undefined);
    return opened.success ? ok(undefined) : err({ code: "BLUETOOTH_PAIRING_FAILED", message: opened.error.message });
  },
  async resolve(selection, purpose) {
    if (!parseTsplSelection(selection)) return err({ code: "PRINTER_IDENTITY_MISMATCH", message: "Saved printer identity is invalid" });
    const paper = tsplAdapter.paperFor(purpose);
    return paper ? ok({ selection, profile: paper.profile }) : err({ code: "UNSUPPORTED_FORMAT", message: "This printer cannot print that label" });
  },
  async send({ printer, purpose, document, copies }) {
    const locator = parseTsplSelection(printer.selection);
    const paper = tsplAdapter.paperFor(purpose);
    if (!locator || !paper) return failed("PRINTER_REJECTED", "The printer cannot take this label", "not-sent");
    const { connection } = locator;
    const bluetoothDenied = () => failed("BLUETOOTH_PERMISSION_DENIED", "Bluetooth permission was denied", "not-sent");
    if (connection.kind === "bluetooth" && !(await canConnectBluetooth())) return bluetoothDenied();
    const pixels = await readLabelPixels(document.uri, document);
    if (!pixels) return failed("LABEL_IMAGE_UNREADABLE", "Could not read the label image", "not-sent");
    const job = encodeLabelJob(pixels, paper, copies);
    const sent = await connected(connection, timeouts.open[connection.kind], (id) => deliver(id, connection.kind, job));
    if (sent.success) return sent.data;
    return connection.kind === "bluetooth" && sent.error.code === "PERMISSION_DENIED" ? bluetoothDenied() : unreached(connection.kind, sent.error.message);
  },
};
