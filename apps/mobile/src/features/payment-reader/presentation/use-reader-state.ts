import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { deriveReaderStatus, type ReaderStatus } from "../domain/reader-status";
import type { ReaderController, ReaderSnapshot } from "../application/reader-controller";

const refreshIntervalMs = 60_000;

export type ReaderGuide = "access" | "app_settings";

/** The reader status of this phone and the activation steps of the screen. Refreshes read local state only. */
export function useReaderState(controller: ReaderController | null) {
  const [snapshot, setSnapshot] = useState<ReaderSnapshot | null>(null);
  const [checking, setChecking] = useState(false);
  const [activationFailed, setActivationFailed] = useState(false);
  const [guide, setGuide] = useState<ReaderGuide | null>(null);
  const awaitingAccess = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const refresh = useCallback(async () => {
    if (!controller) return;
    const next = await controller.readSnapshot();
    if (mounted.current) setSnapshot(next);
  }, [controller]);

  const comeBack = useCallback(async () => {
    if (!controller) return;
    if (!awaitingAccess.current) return refresh();
    awaitingAccess.current = false;
    setChecking(true);
    const outcome = await controller.completeActivation();
    await refresh();
    if (!mounted.current) return;
    setChecking(false);
    setGuide(null);
    setActivationFailed(outcome !== "enabled");
  }, [controller, refresh]);

  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => { if (state === "active") void comeBack(); });
    const timer = setInterval(() => { void refresh(); }, refreshIntervalMs);
    return () => { subscription.remove(); clearInterval(timer); };
  }, [comeBack, refresh]);

  const activate = useCallback(async () => {
    if (!controller) return;
    setActivationFailed(false);
    const started = await controller.activate();
    if (!mounted.current) return;
    if (started.kind === "enabled") return refresh();
    if (started.kind === "failed") return setActivationFailed(true);
    awaitingAccess.current = true;
    setGuide(started.fallback ? "app_settings" : "access");
  }, [controller, refresh]);

  const deactivate = useCallback(async () => {
    if (!controller) return;
    await controller.deactivate();
    setActivationFailed(false);
    setGuide(null);
    await refresh();
  }, [controller, refresh]);

  const retryUnsent = useCallback(async () => {
    if (!controller) return;
    await controller.retryUnsent();
    await refresh();
  }, [controller, refresh]);

  const status: ReaderStatus | null = snapshot ? deriveReaderStatus({ ...snapshot, checking, activationFailed }) : null;
  return { status, now: snapshot?.now ?? new Date(), guide, activate, deactivate, retryUnsent, refresh };
}
