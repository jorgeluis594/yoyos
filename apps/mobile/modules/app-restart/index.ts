import { requireOptionalNativeModule } from "expo";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

export type AppRestartError = { message: string; code: "MODULE_UNAVAILABLE" | "NATIVE_CALL_FAILED" };

type Native = { restart: () => Promise<void> };

/** Ends the app's process and opens the app again; on success nothing after the call runs. Never throws. */
export async function restartApp(): Promise<Result<null, AppRestartError>> {
  const native = requireOptionalNativeModule<Native>("AppRestart");
  if (!native) return err({ code: "MODULE_UNAVAILABLE", message: "App restart native module is unavailable" });
  try {
    await native.restart();
    return ok(null);
  } catch {
    return err({ code: "NATIVE_CALL_FAILED", message: "App restart native call failed" });
  }
}
