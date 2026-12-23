import * as Crypto from "expo-crypto";
import { AppState } from "react-native";
import { createWhatsAppRuntime, type WhatsAppRuntime } from "@mobile/features/whatsapp/composition";
import type { WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import { openWhatsAppDatabase } from "@mobile/features/whatsapp/infrastructure/local-database";
import { request, sessionGeneration } from "@mobile/composition/auth";
import { whatsapp } from "@mobile/composition/whatsapp";
import { orderLinks } from "@mobile/features/orders/order-link-composition";

const client = whatsapp.client;
const gateway: WhatsAppGateway = {
  initialize: () => whatsapp.initialize(),
  connect: () => client.connect(),
  disconnect: () => client.disconnect(),
  logout: () => client.logout(),
  readInbox: (limit) => client.readInbox(limit),
  deleteInboxEntries: (sequences) => client.deleteInboxEntries(sequences),
  completeMessages: (items) => client.completeMessages(items),
  downloadImage: (reference) => client.downloadImage(reference),
  deleteDownloadedImage: (messageId) => client.deleteDownloadedImage(messageId),
  addListener: (event, listener) => client.addListener(event, listener),
  supportsSending: () => client.supportsSending(),
  newOutgoingMessage: (input) => client.newOutgoingMessage(input),
  sendText: (input) => client.sendText(input),
};

let runtime: Promise<WhatsAppRuntime> | undefined;

/** The single runtime of the app, created on first use because the encrypted database opens asynchronously. */
export function getWhatsAppRuntime(): Promise<WhatsAppRuntime> {
  runtime ??= openWhatsAppDatabase().then((database) => createWhatsAppRuntime({
    database,
    request,
    gateway,
    orders: orderLinks,
    generation: sessionGeneration,
    newId: () => Crypto.randomUUID(),
    now: () => new Date(),
    random: Math.random,
    debug: __DEV__ ? (event, detail) => console.log(`[whatsapp] ${event}`, detail ?? "") : undefined,
    schedule: (ms, run) => { const handle = setTimeout(run, ms); return () => clearTimeout(handle); },
    onForeground: (run) => { AppState.addEventListener("change", (state) => { if (state === "active") run(); }); },
  })).catch((error: unknown) => {
    runtime = undefined;
    throw error;
  });
  return runtime;
}
