import type { Result } from "@shared/result";
import { readerIntent } from "../domain/reader-owner";
import type { ReaderStatusInput } from "../domain/reader-status";
import type { NativeReader, ReaderError, ReaderStateStore } from "./ports";

export type SettingsOutcome = "opened" | "fallback_opened" | "unavailable";

/** What the phone and Android answer about the reader; every call reads local state only. */
export type ReaderEnvironment = Readonly<{
  isAccessGranted: () => Promise<boolean>;
  /** `true` when Android battery optimization applies to Yoyos. */
  isBatteryRestricted: () => Promise<boolean>;
  isOnline: () => Promise<boolean>;
  isXiaomiFamily: () => boolean;
  openAccessSettings: () => Promise<SettingsOutcome>;
  openBatterySettings: () => Promise<SettingsOutcome>;
}>;

export type ReaderSnapshot = Omit<ReaderStatusInput, "checking" | "activationFailed">;

export type ActivationStarted =
  | Readonly<{ kind: "enabled" }>
  /** Android's access screen (or Yoyos' own page, when `fallback`) was opened for the seller. */
  | Readonly<{ kind: "access_requested"; fallback: boolean }>
  | Readonly<{ kind: "failed" }>;

export type ActivationCompleted = "enabled" | "access_not_granted" | "failed";

export type ReaderController = Readonly<{
  isXiaomi: () => boolean;
  /** Reads local state only; never calls core. */
  readSnapshot: () => Promise<ReaderSnapshot>;
  activate: () => Promise<ActivationStarted>;
  /** Runs when the seller comes back from Android's settings. */
  completeActivation: () => Promise<ActivationCompleted>;
  deactivate: () => Promise<boolean>;
  retryUnsent: () => Promise<void>;
  openAccessSettings: () => Promise<SettingsOutcome>;
  openBatterySettings: () => Promise<SettingsOutcome>;
}>;

export type ReaderControllerDependencies = Readonly<{
  accountKey: string;
  native: Pick<NativeReader, "readConfiguration" | "listCaptured" | "resetFailed">;
  store: Pick<ReaderStateStore, "readLastReceived">;
  environment: ReaderEnvironment;
  enable: () => Promise<Result<void, ReaderError>>;
  disable: () => Promise<Result<void, ReaderError>>;
  drain: () => Promise<void>;
  now: () => Date;
}>;

/** The reader operations one account's screens use on this phone. */
export function createReaderController(dependencies: ReaderControllerDependencies): ReaderController {
  const { accountKey, native, store, environment } = dependencies;

  async function readSnapshot(): Promise<ReaderSnapshot> {
    const configuration = await native.readConfiguration();
    const intent = configuration.success ? readerIntent(configuration.data, accountKey) : "never";
    const [accessGranted, batteryRestricted, online, queue, lastReceived] = await Promise.all([
      environment.isAccessGranted(),
      environment.isBatteryRestricted(),
      environment.isOnline(),
      native.listCaptured(),
      store.readLastReceived(accountKey),
    ]);
    return {
      intent,
      accessGranted,
      entries: queue.success ? queue.data.map((entry) => ({ status: entry.status, postedAt: entry.postedAt })) : [],
      lastReceived,
      online,
      batteryRestricted,
      now: dependencies.now(),
    };
  }

  async function enableNow(): Promise<boolean> {
    return (await dependencies.enable()).success;
  }

  return {
    isXiaomi: environment.isXiaomiFamily,
    readSnapshot,
    activate: async () => {
      if (await environment.isAccessGranted()) return (await enableNow()) ? { kind: "enabled" } : { kind: "failed" };
      const outcome = await environment.openAccessSettings();
      return outcome === "unavailable" ? { kind: "failed" } : { kind: "access_requested", fallback: outcome === "fallback_opened" };
    },
    completeActivation: async () => {
      if (!(await environment.isAccessGranted())) return "access_not_granted";
      return (await enableNow()) ? "enabled" : "failed";
    },
    deactivate: async () => (await dependencies.disable()).success,
    retryUnsent: async () => {
      await native.resetFailed();
      await dependencies.drain();
    },
    openAccessSettings: environment.openAccessSettings,
    openBatterySettings: environment.openBatterySettings,
  };
}

