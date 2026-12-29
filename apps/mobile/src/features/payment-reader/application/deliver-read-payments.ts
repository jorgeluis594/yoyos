import type { Country } from "@shared/country";
import { isTooOld, type ReadPayment, type WalletNotificationRules } from "../domain/read-payment";
import type { NativeReader, QueuedCapture, ReaderStateStore, SendAnswer, SendFailure, WalletPaymentSender } from "./ports";

export type DeliverDependencies = Readonly<{
  native: Pick<NativeReader, "readConfiguration" | "listCaptured" | "remove" | "markFailed">;
  send: WalletPaymentSender;
  store: Pick<ReaderStateStore, "readCountry" | "writeLastReceived">;
  rulesFor: (country: Country) => WalletNotificationRules | null;
  now: () => Date;
  /** Turns the reader off and drops its queue, when core says the account may not use it. */
  release: () => Promise<unknown>;
  /** How long a send may take before it counts as failed; 10 seconds by default. */
  sendTimeoutMs?: number;
}>;

/** Why a run ended before the end of the queue; `null` when it went through every entry. */
export type DeliveryStop = "inactive" | "no_connection" | "no_session" | "retryable" | "unreadable" | "not_allowed";
export type DeliveryOutcome = Readonly<{ sent: number; stoppedBy: DeliveryStop | null }>;

const defaultSendTimeoutMs = 10_000;

async function sendWithTimeout(
  send: WalletPaymentSender,
  payment: ReadPayment,
  timeoutMs: number,
): Promise<{ success: true; data: SendAnswer } | { success: false; error: SendFailure }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<{ success: false; error: SendFailure }>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ success: false, error: { code: "retryable", message: "Core did not answer in time" } });
    }, timeoutMs);
  });
  try {
    return await Promise.race([send(payment, controller.signal), timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/** Drains the native queue once: parses each capture and sends the payments to core one by one. */
export async function deliverReadPayments(dependencies: DeliverDependencies): Promise<DeliveryOutcome> {
  const { native, send, store, rulesFor, now } = dependencies;
  const configuration = await native.readConfiguration();
  if (!configuration.success || !configuration.data.enabled || configuration.data.ownerKey === null) return { sent: 0, stoppedBy: "inactive" };
  const ownerKey = configuration.data.ownerKey;
  const country = await store.readCountry(ownerKey);
  const rules = country === null ? null : rulesFor(country);
  const listed = await native.listCaptured();
  if (!listed.success || rules === null) return { sent: 0, stoppedBy: "unreadable" };

  let sent = 0;
  const queue = [...listed.data].sort((a, b) => a.postedAt - b.postedAt);
  for (const entry of queue) {
    // A refused entry waits for the seller's «Reintentar», which makes it pending again.
    if (entry.status === "refused") continue;
    const payment = readPayment(entry, rules, now());
    if (payment === null) { await native.remove([entry.id]); continue; }
    // A turn-off or another account during the drain stops it: the snapshot is no longer ours to send.
    if (!(await stillReading(native, ownerKey))) return { sent, stoppedBy: "inactive" };
    const answer = await sendWithTimeout(send, payment, dependencies.sendTimeoutMs ?? defaultSendTimeoutMs);
    if (answer.success) {
      sent += 1;
      await native.remove([entry.id]);
      // The time shown is core's: it counts only from the server receipt, and not after the reader was turned off.
      if (answer.data.status !== "expired" && (await stillReading(native, ownerKey))) await store.writeLastReceived(ownerKey, { at: answer.data.receivedAt, provider: payment.provider });
      continue;
    }
    switch (answer.error.code) {
      case "no_connection":
      case "no_session":
        return { sent, stoppedBy: answer.error.code };
      case "retryable":
        await native.markFailed([entry.id], "retryable");
        return { sent, stoppedBy: "retryable" };
      case "not_allowed":
        await dependencies.release();
        return { sent, stoppedBy: "not_allowed" };
      case "refused":
        await native.markFailed([entry.id], "refused");
    }
  }
  return { sent, stoppedBy: null };
}

async function stillReading(native: Pick<NativeReader, "readConfiguration">, ownerKey: string): Promise<boolean> {
  const configuration = await native.readConfiguration();
  return configuration.success && configuration.data.enabled && configuration.data.ownerKey === ownerKey;
}

/** A capture too old, not a payment or not readable is dropped by the caller: `null`. */
function readPayment(entry: QueuedCapture, rules: WalletNotificationRules, at: Date): ReadPayment | null {
  if (isTooOld(new Date(entry.postedAt), at)) return null;
  const parsed = rules.parse(entry);
  return parsed.success ? parsed.data : null;
}

export type DeliveryRunner = Readonly<{
  /** Runs a drain, or, when one is running, asks for one more after it; the answer settles when the pending run ends. */
  requestDrain: () => Promise<void>;
}>;

/** One drain at a time: requests made while it runs are folded into a single rerun. */
export function createDeliveryRunner(dependencies: DeliverDependencies): DeliveryRunner {
  let running: Promise<void> | null = null;
  let rerun = false;

  async function loop(): Promise<void> {
    for (;;) {
      rerun = false;
      try {
        await deliverReadPayments(dependencies);
      } catch {
        // A failed drain leaves the queue as it is; the next trigger tries again.
      }
      // Leaving is decided and `running` cleared in the same synchronous step, so a request cannot land in between.
      if (!rerun) { running = null; return; }
    }
  }

  return {
    requestDrain: () => {
      if (running !== null) {
        rerun = true;
        return running;
      }
      running = loop();
      return running;
    },
  };
}
