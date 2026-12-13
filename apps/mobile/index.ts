import { AppRegistry, Platform } from "react-native";
import { CAPTURED_TASK_NAME } from "./modules/notification-reader";
import { paymentReader } from "./src/composition/payment-reader";
import { createReaderTask } from "./src/features/payment-reader/presentation/headless-task";

// The Android notification listener starts this task on every capture, with the app closed or open.
if (Platform.OS === "android") {
  const task = createReaderTask(paymentReader.drain);
  AppRegistry.registerHeadlessTask(CAPTURED_TASK_NAME, () => task);
  paymentReader.startTriggers();
  // A capture waiting from before the app started is sent as soon as the app runs.
  void paymentReader.drain();
}

import "expo-router/entry";
