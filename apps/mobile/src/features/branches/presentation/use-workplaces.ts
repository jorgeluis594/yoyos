import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useSignedInAccount, workplaces } from "@mobile/composition/branches";

/**
 * Where the signed-in person works, shared by all screens. It is read when the app is opened or comes back to the front;
 * `refresh` reads it again, after a refusal of a place or to retry.
 */
export function useWorkplaces() {
  const account = useSignedInAccount();
  const state = useSyncExternalStore(workplaces.subscribe, () => workplaces.snapshot(account ?? ""));
  const refresh = useCallback(() => account ? workplaces.refresh(account) : Promise.resolve(), [account]);
  useEffect(() => {
    if (account && workplaces.snapshot(account).status !== "ready") void refresh();
    const subscription = AppState.addEventListener("change", (next) => { if (next === "active") void refresh(); });
    return () => subscription.remove();
  }, [account, refresh]);
  // The store was cleared by a change of session while this screen was open.
  const unread = state.status === "loading";
  useEffect(() => { if (account && unread) void refresh(); }, [account, unread, refresh]);
  return { state, refresh };
}
