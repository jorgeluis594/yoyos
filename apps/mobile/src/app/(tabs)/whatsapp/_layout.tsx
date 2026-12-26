import { Stack } from "expo-router";
import { MenuInset } from "@mobile/components/menu-inset";

export default function WhatsAppStack() {
  return <MenuInset><Stack screenOptions={{ headerShown: false }} /></MenuInset>;
}
