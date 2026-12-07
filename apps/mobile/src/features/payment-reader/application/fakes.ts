import { err, ok } from "@shared/functional";
import type { Country } from "@shared/country";
import type { ReaderConfiguration, LastReceived, NativeReader, QueuedCapture, ReaderStateStore, SendAnswer, SendFailure, WalletPaymentSender } from "./ports";
import type { ReadPayment } from "../domain/read-payment";

export const ownerKey = "user-1:company-1";

export function createFakeNativeReader(initial: Partial<ReaderConfiguration> = {}) {
  const state = {
    configuration: { enabled: true, ownerKey: ownerKey as string | null, packages: ["pkg"], maxAgeMs: 3_600_000, ...initial } as ReaderConfiguration,
    queue: [] as QueuedCapture[],
  };
  const reader: NativeReader = {
    configure: async (configuration) => { state.configuration = configuration; return ok(undefined); },
    readConfiguration: async () => ok(state.configuration),
    listCaptured: async () => ok([...state.queue]),
    remove: async (ids) => { state.queue = state.queue.filter((entry) => !ids.includes(entry.id)); return ok(undefined); },
    markFailed: async (ids, kind) => {
      state.queue = state.queue.map((entry) => (ids.includes(entry.id) ? { ...entry, status: kind === "retryable" ? "failed_retryable" : "refused" } : entry));
      return ok(undefined);
    },
    resetFailed: async () => { state.queue = state.queue.map((entry) => ({ ...entry, status: "pending" })); return ok(undefined); },
    clear: async () => { state.queue = []; return ok(undefined); },
  };
  return { reader, state };
}

export function createFakeStateStore() {
  const state = { lastReceived: new Map<string, LastReceived>(), countries: new Map<string, Country>() };
  const store: ReaderStateStore = {
    readLastReceived: async (key) => state.lastReceived.get(key) ?? null,
    writeLastReceived: async (key, value) => { state.lastReceived.set(key, value); },
    readCountry: async (key) => state.countries.get(key) ?? null,
    writeCountry: async (key, country) => { state.countries.set(key, country); return true; },
    clear: async (key) => { state.lastReceived.delete(key); state.countries.delete(key); },
  };
  return { store, state };
}

type Script = (payment: ReadPayment, signal: AbortSignal) => ReturnType<WalletPaymentSender>;

/** A sender that records every payment it receives and answers with `script` (created by default). */
export function createFakeSender(script?: Script) {
  const sent: ReadPayment[] = [];
  const state = { script: script ?? (async () => ok<SendAnswer>({ status: "created", receivedAt: new Date("2026-12-07T10:00:05Z") })) };
  const send: WalletPaymentSender = (payment, signal) => { sent.push(payment); return state.script(payment, signal); };
  return { send, sent, state };
}

export const failWith = (code: SendFailure["code"]) => async () => err<SendFailure>({ code, message: code });
