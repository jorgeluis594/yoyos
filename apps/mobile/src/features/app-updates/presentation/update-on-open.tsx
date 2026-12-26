import { useEffect, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import type { Result } from "@shared/result";
import type { AppUpdateError } from "../domain/app-version";

export type UpdateOnOpenOperations = Readonly<{
  hasDownloadedUpdate: () => boolean;
  applyDownloadedUpdate: () => Promise<Result<"restarting" | "current", AppUpdateError>>;
  downloadNewerVersion: () => Promise<void>;
}>;

/**
 * Mounting the root is the moment of opening the app, also when a native service kept the process
 * alive: only then is a downloaded update applied, before anything of the app is drawn.
 */
export function UpdateOnOpen({ updates, children }: Readonly<{ updates: UpdateOnOpenOperations; children: ReactNode }>) {
  // Decided once per mount: what finishes downloading later waits for the next opening.
  const [restarting, setRestarting] = useState(() => updates.hasDownloadedUpdate());

  useEffect(() => {
    if (!restarting) return;
    let started = false;
    const apply = () => {
      if (started) return;
      started = true;
      void updates.applyDownloadedUpdate().then((result) => {
        if (!result.success || result.data === "current") setRestarting(false);
      });
    };
    // The library would resume the previous, destroyed activity if none is resumed yet.
    const appState = AppState.addEventListener("change", (next) => { if (next === "active") apply(); });
    if (AppState.currentState === "active") apply();
    return () => appState.remove();
  }, [restarting, updates]);

  useEffect(() => {
    if (restarting) return;
    const look = () => { void updates.downloadNewerVersion(); };
    look();
    const appState = AppState.addEventListener("change", (next) => { if (next === "active") look(); });
    return () => appState.remove();
  }, [restarting, updates]);

  return restarting ? null : children;
}
