import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { cashRegister } from "@mobile/features/cash-register/composition";
import { isBranchRefusal, type RegisterState } from "../domain/register";

export type RegisterView = Readonly<{ status: "loading" | "failed" }> | RegisterState;

/**
 * The register of a branch, read on opening the screen, on coming back to it or to the app and on demand. A read that fails leaves
 * it `failed`, never «closed». Nothing is read while `ready` is false, which is while the branch is not known.
 */
export function useRegister(branchId: string | null, ready: boolean, onBranchRefused?: () => void) {
  const [held, setHeld] = useState<Readonly<{ branchId: string | null; view: RegisterView }> | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const ticket = useRef(0);
  const refused = useRef(onBranchRefused);
  useEffect(() => { refused.current = onBranchRefused; });

  /** `null` when a newer read started meanwhile. */
  const reload = useCallback(async (): Promise<RegisterView | null> => {
    if (!ready) return null;
    const mine = ++ticket.current;
    const answer = await cashRegister.readRegister(branchId);
    if (mine !== ticket.current) return null;
    const view: RegisterView = answer.success ? answer.data : { status: "failed" };
    setHeld({ branchId, view });
    if (!answer.success && answer.error.kind === "refused" && isBranchRefusal(answer.error.refusal)) refused.current?.();
    return view;
  }, [branchId, ready]);

  useFocusEffect(useCallback(() => { void reload(); }, [reload]));
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => { if (next === "active") void reload(); });
    return () => subscription.remove();
  }, [reload]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }, [reload]);
  /** Forgets what was read, so it is not shown again until a read answers. */
  const reset = useCallback(async () => {
    setHeld(null);
    await reload();
  }, [reload]);

  const view: RegisterView = held && held.branchId === branchId ? held.view : { status: "loading" };
  return { view, reload, refresh, refreshing, reset };
}
