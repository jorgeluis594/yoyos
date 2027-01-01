import { Stack } from 'expo-router';

/** Tabs hold the primary destinations; product create and edit open above them, full screen. */
export default function RootStack() {
  return <Stack screenOptions={{ headerShown: false }}>
    <Stack.Screen name="(tabs)" />
    <Stack.Screen name="products" />
    <Stack.Screen name="in-store-sale" />
    <Stack.Screen name="cash-register" />
    <Stack.Screen name="account/index" />
    <Stack.Screen name="customer-message/[messageId]" />
  </Stack>;
}
