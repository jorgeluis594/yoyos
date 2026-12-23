import * as SecureStore from "expo-secure-store";
import { sendProofPhone } from "@mobile/composition/send-proof-phone";
import { whatsapp } from "@mobile/composition/whatsapp";
import { createSendProof, type SendProof } from "@mobile/features/whatsapp/application/send-proof";

const storageKey = "whatsapp.send-proof";

export const sendProof: SendProof | null = sendProofPhone === null ? null : createSendProof({
  client: whatsapp.client,
  storage: {
    read: () => SecureStore.getItemAsync(storageKey),
    write: (value) => SecureStore.setItemAsync(storageKey, value),
  },
  now: () => new Date(),
});
