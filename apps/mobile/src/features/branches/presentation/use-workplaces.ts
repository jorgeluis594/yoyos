import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { workplaces } from "@mobile/composition/branches";
import { useAccess } from "@mobile/features/users/presentation/access-provider";

/**
 * Where the signed-in person works, shared by all screens. It is read when the app is opened or comes back to the front;
 * `refresh` reads it again, after a refusal of a place or to retry.
 */
export function useWorkplaces() {
  const { state: access } = useAccess();
  const account = access.status === "ready" ? `${access.user.companyId}:${access.user.id}` : null;
  const state = useSyncExternalStore(workplaces.subscribe, () => workplaces.snapshot(account ?? ""));
  const refresh = useCallback(() => account ? workplaces.refresh(account) : Promise.resolve(), [account]);
  useEffect(() => {
    if (account && workplaces.snapshot(account).status !== "ready") void refresh();
    const subscription = AppState.addEventListener("change", (next) => { if (next === "active") void refresh(); });
    return () => subscription.remove();
  }, [account, refresh]);
  return { state, refresh };
}
