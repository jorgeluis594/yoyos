import type { WalletProvider } from "@shared/wallet-providers";
import { isTooOld } from "./read-payment";

export type QueueEntryStatus = "pending" | "failed_retryable" | "refused";
export type QueueEntrySummary = Readonly<{ status: QueueEntryStatus; postedAt: number }>;

export type UnsentNotice = Readonly<{ count: number; cause: "offline" | "refused" }>;

export type ReaderStatus =
  | Readonly<{ kind: "not_active"; reason: "never" | "turned_off" | "activation_failed" }>
  | Readonly<{ kind: "checking" }>
  | Readonly<{ kind: "stopped" }>
  | Readonly<{
      kind: "active";
      lastReceived: Readonly<{ at: Date; provider: WalletProvider }> | null;
      unsent: UnsentNotice | null;
      batteryRestricted: boolean;
    }>;

/** What the seller chose for this account on this phone: never turned it on, turned it off, or on. */
export type ReaderIntent = "never" | "turned_off" | "on";

export type ReaderStatusInput = Readonly<{
  checking: boolean;
  intent: ReaderIntent;
  /** The seller came back from Android's settings and the access was not granted. */
  activationFailed: boolean;
  accessGranted: boolean;
  entries: readonly QueueEntrySummary[];
  lastReceived: Readonly<{ at: Date; provider: WalletProvider }> | null;
  online: boolean;
  batteryRestricted: boolean;
  now: Date;
}>;

function unsentNotice(entries: readonly QueueEntrySummary[], online: boolean, now: Date): UnsentNotice | null {
  const recent = entries.filter((entry) => !isTooOld(new Date(entry.postedAt), now));
  if (recent.length === 0) return null;
  if (recent.some((entry) => entry.status === "refused")) return { count: recent.length, cause: "refused" };
  if (!online) return { count: recent.length, cause: "offline" };
  // Online, a `pending` entry is a drain about to run or running: nothing to tell yet.
  return recent.some((entry) => entry.status === "failed_retryable") ? { count: recent.length, cause: "refused" } : null;
}

export function deriveReaderStatus(input: ReaderStatusInput): ReaderStatus {
  if (input.checking) return { kind: "checking" };
  if (input.intent !== "on") {
    return { kind: "not_active", reason: input.activationFailed ? "activation_failed" : input.intent === "never" ? "never" : "turned_off" };
  }
  if (!input.accessGranted) return { kind: "stopped" };
  return {
    kind: "active",
    lastReceived: input.lastReceived,
    unsent: unsentNotice(input.entries, input.online, input.now),
    batteryRestricted: input.batteryRestricted,
  };
}
