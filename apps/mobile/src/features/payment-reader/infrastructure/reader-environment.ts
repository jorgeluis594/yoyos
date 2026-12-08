import { Platform } from "react-native";
import * as Network from "expo-network";
import { notificationReader } from "@mobile/modules/notification-reader";
import type { ReaderEnvironment, SettingsOutcome } from "../application/reader-controller";

const xiaomiFamily = ["xiaomi", "redmi", "poco"];

const outcomeOf = (result: Awaited<ReturnType<typeof notificationReader.openAccessSettings>>): SettingsOutcome => (result.success ? result.data : "unavailable");

/** Android answers for the reader: notification access, battery optimization, connectivity and the settings screens. */
export const readerEnvironment: ReaderEnvironment = {
  isAccessGranted: async () => {
    const result = await notificationReader.isAccessGranted();
    return result.success && result.data;
  },
  isBatteryRestricted: async () => {
    const result = await notificationReader.isIgnoringBatteryOptimizations();
    return result.success && !result.data;
  },
  isOnline: async () => {
    try {
      const state = await Network.getNetworkStateAsync();
      return state.isConnected === true && state.isInternetReachable !== false;
    } catch {
      return true;
    }
  },
  isXiaomiFamily: () => {
    const manufacturer = Platform.OS === "android" ? String((Platform.constants as { Manufacturer?: string }).Manufacturer ?? "") : "";
    return xiaomiFamily.includes(manufacturer.toLowerCase());
  },
  openAccessSettings: async () => outcomeOf(await notificationReader.openAccessSettings()),
  openBatterySettings: async () => outcomeOf(await notificationReader.openBatterySettings()),
};
