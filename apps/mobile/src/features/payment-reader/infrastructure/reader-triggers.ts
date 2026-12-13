import { AppState } from "react-native";
import * as Network from "expo-network";
import type { ReaderTriggerDependencies } from "../application/reader-triggers";

/** Connectivity and foreground events of the running app. */
export const readerTriggerSources: Pick<ReaderTriggerDependencies, "onConnectivityRestored" | "onAppActive"> = {
  onConnectivityRestored: (listener) => {
    const subscription = Network.addNetworkStateListener((state) => {
      if (state.isConnected === true && state.isInternetReachable !== false) listener();
    });
    return () => subscription.remove();
  },
  onAppActive: (listener) => {
    const subscription = AppState.addEventListener("change", (state) => { if (state === "active") listener(); });
    return () => subscription.remove();
  },
};
