import { Stack } from "expo-router";
import { sendProofPhone } from "@mobile/composition/send-proof-phone";

export default function ChatsStack() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={sendProofPhone !== null}>
        <Stack.Screen name="send-proof" />
      </Stack.Protected>
    </Stack>
  );
}
