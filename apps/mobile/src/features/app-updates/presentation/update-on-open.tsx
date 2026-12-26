import { useEffect, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import type { Result } from "@shared/result";
import type { AppUpdateError } from "../domain/app-version";

export type UpdateOnOpenOperations = Readonly<{
  hasDownloadedUpdate: () => boolean;
  /** Whether the root already mounted in this JavaScript runtime. */
  openedBefore: () => boolean;
  noteOpening: () => void;
  applyDownloadedUpdate: () => Promise<Result<"restarting" | "current", AppUpdateError>>;
  downloadNewerVersion: () => Promise<void>;
}>;

/** How long nothing is drawn waiting to restart before the current version is drawn after all. */
const restartWaitMilliseconds = 5_000;

/**
 * Mounting the root again is opening the app while a native service kept the process alive: only
 * then is a downloaded update applied, before anything of the app is drawn. The first mount of a
 * runtime never restarts: a cold start already runs the newest version downloaded before. An opening
 * from a notice not handled yet keeps the current version, so the notice opens its destination.
 */
export function UpdateOnOpen({ updates, hasUnhandledNotice, children }: Readonly<{ updates: UpdateOnOpenOperations; hasUnhandledNotice: () => Promise<boolean>; children: ReactNode }>) {
  // Decided once per mount: what finishes downloading later waits for the next opening.
  const [restarting, setRestarting] = useState(() => updates.openedBefore() && updates.hasDownloadedUpdate());

  useEffect(() => { updates.noteOpening(); }, [updates]);

  useEffect(() => {
    if (!restarting) return;
    let started = false;
    let givenUp = false;
    const giveUp = () => {
      givenUp = true;
      setRestarting(false);
    };
    // The splash stays while nothing is drawn, so neither `active` nor the restart is waited for forever.
    const deadline = setTimeout(giveUp, restartWaitMilliseconds);
    const apply = async () => {
      if (started || givenUp) return;
      started = true;
      // Asked only now: a tap may arrive a little after the mount.
      if (await hasUnhandledNotice()) return giveUp();
      if (givenUp) return;
      const result = await updates.applyDownloadedUpdate();
      if (!result.success || result.data === "current") giveUp();
    };
    // The library would resume the previous, destroyed activity if none is resumed yet.
    const appState = AppState.addEventListener("change", (next) => { if (next === "active") void apply().catch(giveUp); });
    if (AppState.currentState === "active") void apply().catch(giveUp);
    return () => {
      givenUp = true;
      clearTimeout(deadline);
      appState.remove();
    };
  }, [restarting, updates, hasUnhandledNotice]);

  useEffect(() => {
    if (restarting) return;
    const look = () => { void updates.downloadNewerVersion(); };
    look();
    const appState = AppState.addEventListener("change", (next) => { if (next === "active") look(); });
    return () => appState.remove();
  }, [restarting, updates]);

  return restarting ? null : children;
}
