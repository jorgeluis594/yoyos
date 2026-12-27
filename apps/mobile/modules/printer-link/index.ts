import { requireOptionalNativeModule } from "expo";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

/** Moves bytes to a printer over the home network or classic Bluetooth. It knows no print language. */
export type LinkTarget =
  | Readonly<{ kind: "network"; host: string; port: number }>
  | Readonly<{ kind: "bluetooth"; address: string }>;
export type LinkError<C extends string> = Readonly<{ code: C; message: string }>;
export type BluetoothDevice = Readonly<{ address: string; name: string | null; category: "printer" | "other" | "unknown" }>;
export type NetworkScanInput = Readonly<{ port: number; skipHosts: readonly string[]; connectTimeoutMs: number; timeoutMs: number }>;

/**
 * What the native code implements. Every call but `close` resolves to
 * `{ status: "ok", data? }` or `{ status: "error", code }`; a `write` error also says whether it `started`.
 */
type NativePrinterLink = {
  scanNetwork(input: NetworkScanInput): Promise<unknown>;
  scanBluetooth(input: Readonly<{ durationMs: number }>): Promise<unknown>;
  open(id: string, target: LinkTarget, timeoutMs: number): Promise<unknown>;
  /** ok data: the reply bytes as a `Uint8Array`, empty when nothing arrived in time. */
  exchange(id: string, bytes: Uint8Array, replyTimeoutMs: number): Promise<unknown>;
  write(id: string, bytes: Uint8Array, timeoutMs: number): Promise<unknown>;
  /** ok data: `{ delivered }`. */
  finish(id: string, timeoutMs: number): Promise<unknown>;
  close(id: string): Promise<unknown>;
};

const messages = {
  NO_LOCAL_NETWORK: "The phone is not on a local network",
  LOCAL_NETWORK_DENIED: "Access to the local network was denied",
  SCAN_FAILED: "Could not search for printers",
  BLUETOOTH_OFF: "Bluetooth is off",
  PERMISSION_DENIED: "Permission was denied",
  UNAVAILABLE: "Bluetooth is unavailable",
  CONNECT_FAILED: "Could not connect to the printer",
  CONNECTION_LOST: "The connection with the printer was lost",
} as const;
const failure = <C extends keyof typeof messages>(code: C) => err({ code, message: messages[code] });

const reply = <D extends z.ZodType, C extends string>(data: D, codes: readonly C[]) => z.discriminatedUnion("status", [
  z.object({ status: z.literal("ok"), data }),
  z.object({ status: z.literal("error"), code: z.enum(codes as [C, ...C[]]) }),
]);
const networkReply = reply(z.array(z.object({ host: z.ipv4() })), ["NO_LOCAL_NETWORK", "LOCAL_NETWORK_DENIED", "SCAN_FAILED"]);
const bluetoothReply = reply(z.array(z.object({ address: z.string().min(1), name: z.string().nullable(), category: z.enum(["printer", "other", "unknown"]) })),
  ["BLUETOOTH_OFF", "PERMISSION_DENIED", "UNAVAILABLE", "SCAN_FAILED"]);
const openReply = reply(z.unknown(), ["CONNECT_FAILED", "PERMISSION_DENIED", "LOCAL_NETWORK_DENIED"]);
const exchangeReply = reply(z.instanceof(Uint8Array), ["CONNECTION_LOST"]);
const writeReply = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ok") }),
  z.object({ status: z.literal("error"), code: z.literal("CONNECTION_LOST"), started: z.boolean() }),
]);
const finishReply = reply(z.object({ delivered: z.boolean() }), ["CONNECTION_LOST"]);

const native = () => requireOptionalNativeModule<NativePrinterLink>("PrinterLink");

/** Connections where a question got no reply: whatever arrives later cannot be told apart from a new reply. */
const silent = new Set<string>();

/** Calls the native module; null stands for a missing module, a rejected call or a reply of another shape. */
async function call<T>(schema: z.ZodType<T>, run: (module: NativePrinterLink) => Promise<unknown>): Promise<T | null> {
  const module = native();
  if (!module) return null;
  try {
    const parsed = schema.safeParse(await run(module));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function scanNetwork(input: NetworkScanInput): Promise<Result<readonly { host: string }[], LinkError<"NO_LOCAL_NETWORK" | "LOCAL_NETWORK_DENIED" | "SCAN_FAILED">>> {
  const result = await call(networkReply, (module) => module.scanNetwork(input));
  if (!result) return failure("SCAN_FAILED");
  return result.status === "ok" ? ok(result.data) : failure(result.code);
}

/** `durationMs` 0 lists the paired devices only. */
export async function scanBluetooth(input: Readonly<{ durationMs: number }>): Promise<Result<readonly BluetoothDevice[], LinkError<"BLUETOOTH_OFF" | "PERMISSION_DENIED" | "UNAVAILABLE" | "SCAN_FAILED">>> {
  if (!native()) return failure("UNAVAILABLE");
  const result = await call(bluetoothReply, (module) => module.scanBluetooth(input));
  if (!result) return failure("SCAN_FAILED");
  return result.status === "ok" ? ok(result.data) : failure(result.code);
}

/** The caller creates the `id`, so `close` also cancels an `open` in progress. */
export async function open(id: string, target: LinkTarget, timeoutMs: number): Promise<Result<void, LinkError<"CONNECT_FAILED" | "PERMISSION_DENIED" | "LOCAL_NETWORK_DENIED">>> {
  silent.delete(id);
  const result = await call(openReply, (module) => module.open(id, target, timeoutMs));
  if (!result) return failure("CONNECT_FAILED");
  return result.status === "ok" ? ok(undefined) : failure(result.code);
}

/** After one exchange without reply, later ones on the connection send nothing and return no bytes. */
export async function exchange(id: string, bytes: Uint8Array, replyTimeoutMs: number): Promise<Result<Uint8Array, LinkError<"CONNECTION_LOST">>> {
  if (silent.has(id)) return ok(new Uint8Array());
  const result = await call(exchangeReply, (module) => module.exchange(id, bytes, replyTimeoutMs));
  if (result?.status !== "ok" || !result.data.length) silent.add(id);
  return result?.status === "ok" ? ok(result.data) : failure("CONNECTION_LOST");
}

/** `started` is true from the first write handed to the system, even if it failed: the label may be partly out. */
export async function write(id: string, bytes: Uint8Array, timeoutMs: number): Promise<Result<void, LinkError<"CONNECTION_LOST"> & Readonly<{ started: boolean }>>> {
  const lost = (started: boolean) => err({ code: "CONNECTION_LOST" as const, message: messages.CONNECTION_LOST, started });
  if (!native()) return lost(false);
  const result = await call(writeReply, (module) => module.write(id, bytes, timeoutMs));
  if (!result) return lost(true);
  return result.status === "ok" ? ok(undefined) : lost(result.started);
}

export async function finish(id: string, timeoutMs: number): Promise<Result<Readonly<{ delivered: boolean }>, LinkError<"CONNECTION_LOST">>> {
  const result = await call(finishReply, (module) => module.finish(id, timeoutMs));
  return result?.status === "ok" ? ok(result.data) : failure("CONNECTION_LOST");
}

export async function close(id: string): Promise<void> {
  silent.delete(id);
  try { await native()?.close(id); } catch { /* Closing cannot change the outcome of what was sent. */ }
}
