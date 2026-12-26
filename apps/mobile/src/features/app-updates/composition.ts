import { applyDownloadedUpdate } from "@mobile/features/app-updates/application/apply-downloaded-update";
import { downloadNewerVersion } from "@mobile/features/app-updates/application/download-newer-version";
import { currentVersion, download, hasDownloadedUpdate, restart } from "@mobile/features/app-updates/infrastructure/updates-gateway";

// Kept here, not in a component, because a process kept alive by a native service mounts the app
// again. Nothing counts as looked at start: the library's own look may have failed without network.
let lastCheckedAt = new Date(0);
let looking: Promise<void> | null = null;
let opened = false;

async function look() {
  const result = await downloadNewerVersion({ lastCheckedAt }, { clock: () => new Date(), download });
  // A failed look does not count: the next return to the foreground tries again.
  if (result.success && result.data !== "too_soon") lastCheckedAt = new Date();
}

export const appUpdates = {
  hasDownloadedUpdate,
  openedBefore: () => opened,
  noteOpening: () => { opened = true; },
  applyDownloadedUpdate: () => applyDownloadedUpdate({ hasDownloadedUpdate, restart }),
  /** A call during a slow download joins it instead of queueing another one. */
  downloadNewerVersion(): Promise<void> {
    looking ??= look().finally(() => { looking = null; });
    return looking;
  },
  currentVersion,
};
