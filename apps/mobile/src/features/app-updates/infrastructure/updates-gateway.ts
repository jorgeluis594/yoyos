import * as Application from "expo-application";
import * as Updates from "expo-updates";
import { Platform } from "react-native";
import { restartApp } from "@mobile/modules/app-restart";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { AppUpdateError, AppVersion } from "../domain/app-version";

// The web shim of expo-updates says it is enabled; debug builds say it is not.
const enabled = () => Platform.OS !== "web" && Updates.isEnabled;

const unavailable = () => err<AppUpdateError>({ code: "UPDATE_UNAVAILABLE", message: "The update service did not answer" });

/** True once a newer update, or the return to the version inside the APK, waits for a restart. */
export function hasDownloadedUpdate(): boolean {
  return enabled() && Updates.latestContext.isUpdatePending;
}

/** A new process, never a reload of the JavaScript: see modules/app-restart. */
export async function restart(): Promise<Result<null, AppUpdateError>> {
  const restarted = await restartApp();
  return restarted.success ? ok(null) : unavailable();
}

export async function download(): Promise<Result<"downloaded" | "none", AppUpdateError>> {
  if (!enabled()) return ok("none");
  try {
    const check = await Updates.checkForUpdateAsync();
    // The check rejects an update that already crashed on this phone and the fetch does not: fetching
    // without it would mark that update as pending again. The fetch is also what records an order to
    // return to the version inside the APK.
    if (!check.isAvailable && !check.isRollBackToEmbedded) return ok("none");
    const fetched = await Updates.fetchUpdateAsync();
    return ok(fetched.isNew || fetched.isRollBackToEmbedded || check.isRollBackToEmbedded ? "downloaded" : "none");
  } catch {
    return unavailable();
  }
}

/**
 * Null where there is no APK, as on the web. The number comes from the APK, never from the configuration
 * in the JavaScript: an update carries the newer number to phones with an older APK.
 */
export function currentVersion(): AppVersion | null {
  const version = Application.nativeApplicationVersion;
  if (!version) return null;
  if (!enabled() || Updates.isEmbeddedLaunch || !Updates.createdAt) return { kind: "installed", version };
  return { kind: "updated", version, publishedAt: Updates.createdAt };
}
