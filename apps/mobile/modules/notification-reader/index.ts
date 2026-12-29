import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

export type NotificationReaderErrorCode =
  | "UNSUPPORTED"
  | "MODULE_UNAVAILABLE"
  | "INVALID_INPUT"
  | "INVALID_NATIVE_RESPONSE"
  | "NATIVE_CALL_FAILED";

export type NotificationReaderError = { message: string; code: NotificationReaderErrorCode };

export type ReaderConfiguration = {
  enabled: boolean;
  ownerKey: string | null;
  packages: string[];
  maxAgeMs: number;
};

export type CapturedEntryStatus = "pending" | "failed_retryable" | "refused";
export type FailureKind = "retryable" | "refused";
export type SettingsOutcome = "opened" | "fallback_opened" | "unavailable";

/** Raw capture: the module does not parse; `id` is stable for the same notification content. */
export type CapturedEntry = {
  id: string;
  packageName: string;
  title: string;
  text: string;
  postedAt: number;
  status: CapturedEntryStatus;
};

/** Name of the Headless JS task the native side starts on every capture. */
export const CAPTURED_TASK_NAME = "notification-reader-captured";

const configInput = z.object({
  enabled: z.boolean(),
  ownerKey: z.string().min(1),
  packages: z.array(z.string().min(1)),
  maxAgeMs: z.number().int().positive(),
});
const configurationSchema = z.object({
  enabled: z.boolean(),
  ownerKey: z.string().nullable(),
  packages: z.array(z.string()),
  maxAgeMs: z.number(),
});
const entrySchema = z.object({
  id: z.string().min(1),
  packageName: z.string().min(1),
  title: z.string(),
  text: z.string(),
  postedAt: z.number(),
  status: z.enum(["pending", "failed_retryable", "refused"]),
});
const settingsSchema = z.enum(["opened", "fallback_opened", "unavailable"]);

type Native = Record<string, (...args: unknown[]) => Promise<unknown>>;

const failure = (code: NotificationReaderErrorCode, message: string) => err<NotificationReaderError>({ code, message });

/** Calls one native function and validates its answer; never throws. */
async function call<T>(
  name: string,
  args: unknown[],
  schema: z.ZodType<T>,
): Promise<Result<T, NotificationReaderError>> {
  if (Platform.OS !== "android") return failure("UNSUPPORTED", "The notification reader is available on Android only");
  const native = requireOptionalNativeModule<Native>("NotificationReader");
  if (!native) return failure("MODULE_UNAVAILABLE", "Notification reader native module is unavailable");
  try {
    const parsed = schema.safeParse(await native[name](...args));
    return parsed.success ? ok(parsed.data) : failure("INVALID_NATIVE_RESPONSE", "Invalid notification reader native response");
  } catch {
    return failure("NATIVE_CALL_FAILED", "Notification reader native call failed");
  }
}

const nothing = z.undefined().or(z.null()).transform(() => undefined);
const idsInput = z.array(z.string().min(1));

export const notificationReader = {
  /** False on iPhone and in an Android build compiled without the module. */
  isAvailable: () => Platform.OS === "android" && requireOptionalNativeModule("NotificationReader") !== null,
  configure(config: z.input<typeof configInput>) {
    const parsed = configInput.safeParse(config);
    if (!parsed.success) return Promise.resolve(failure("INVALID_INPUT", "Invalid notification reader configuration"));
    const { enabled, ownerKey, packages, maxAgeMs } = parsed.data;
    return call("configure", [enabled, ownerKey, packages, maxAgeMs], nothing);
  },
  readConfiguration: () => call("readConfiguration", [], configurationSchema),
  isAccessGranted: () => call("isAccessGranted", [], z.boolean()),
  openAccessSettings: () => call("openAccessSettings", [], settingsSchema),
  openAppSettings: () => call("openAppSettings", [], settingsSchema),
  isIgnoringBatteryOptimizations: () => call("isIgnoringBatteryOptimizations", [], z.boolean()),
  openBatterySettings: () => call("openBatterySettings", [], settingsSchema),
  listCaptured: () => call("listCaptured", [], z.array(entrySchema)),
  remove(ids: string[]) {
    return idsInput.safeParse(ids).success ? call("remove", [ids], nothing) : Promise.resolve(failure("INVALID_INPUT", "Invalid ids"));
  },
  markFailed(ids: string[], kind: FailureKind) {
    return idsInput.safeParse(ids).success ? call("markFailed", [ids, kind], nothing) : Promise.resolve(failure("INVALID_INPUT", "Invalid ids"));
  },
  resetFailed: () => call("resetFailed", [], nothing),
  clear: () => call("clear", [], nothing),
};
