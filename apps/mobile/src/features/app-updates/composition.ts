import { applyDownloadedUpdate } from "@mobile/features/app-updates/application/apply-downloaded-update";
import { downloadNewerVersion } from "@mobile/features/app-updates/application/download-newer-version";
import { currentVersion, download, hasDownloadedUpdate, restart } from "@mobile/features/app-updates/infrastructure/updates-gateway";

// The library already looks on each cold start. Kept here, not in a component, because a process
// kept alive by a native service mounts the app again.
let lastCheckedAt = new Date();

export const appUpdates = {
  hasDownloadedUpdate,
  applyDownloadedUpdate: () => applyDownloadedUpdate({ hasDownloadedUpdate, restart }),
  async downloadNewerVersion() {
    const result = await downloadNewerVersion({ lastCheckedAt }, { clock: () => new Date(), download });
    // A failed look does not count: the next return to the foreground tries again.
    if (result.success && result.data !== "too_soon") lastCheckedAt = new Date();
  },
  currentVersion,
};
