import * as Application from "expo-application";
import * as Updates from "expo-updates";
import { Platform } from "react-native";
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

export async function restart(): Promise<Result<null, AppUpdateError>> {
  try {
    await Updates.reloadAsync();
    return ok(null);
  } catch {
    return unavailable();
  }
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

/** Null where there is no APK, as on the web. */
export function currentVersion(): AppVersion | null {
  const build = Application.nativeBuildVersion;
  if (!build) return null;
  if (!enabled() || Updates.isEmbeddedLaunch || !Updates.updateId || !Updates.createdAt) return { kind: "installed", build };
  return { kind: "updated", build, updateId: Updates.updateId, publishedAt: Updates.createdAt };
}
