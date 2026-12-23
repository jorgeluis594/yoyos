import { Stack } from "expo-router";
import { RequirePermission } from "@mobile/features/users/presentation/use-can";

export default function SettingsStack() {
  return <RequirePermission permission="settings.manage" fallback="/"><Stack screenOptions={{ headerShown: false }} /></RequirePermission>;
}
