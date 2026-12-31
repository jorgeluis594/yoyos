import { z } from "zod";
import type { MessagingConnectionState } from "@core/src/features/messaging-connection/domain/messaging-connection";

const phoneNumber = z.string().min(1);
const date = z.string().datetime();

/** What the loader gives the page. A connection that could not be read is its own state, never `not_connected`. */
export const connectionJsonSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("unreadable") }),
  z.object({ kind: z.literal("not_connected") }),
  z.object({ kind: z.literal("connected"), phoneNumber, connectedAt: date }),
  z.object({ kind: z.literal("disconnected"), phoneNumber, disconnectedAt: date }),
]);
export type ConnectionJson = z.infer<typeof connectionJsonSchema>;

export function toConnectionJson(state: MessagingConnectionState): ConnectionJson {
  if (state.kind === "connected") return { kind: "connected", phoneNumber: state.phoneNumber, connectedAt: state.connectedAt.toISOString() };
  if (state.kind === "disconnected") return { kind: "disconnected", phoneNumber: state.phoneNumber, disconnectedAt: state.disconnectedAt.toISOString() };
  return state;
}

// The identifiers end in a provider address: digits only.
const identifier = z.string().regex(/^\d{1,32}$/);
export const connectionActionSchema = z.discriminatedUnion("intent", [
  z.object({ intent: z.literal("connect"), code: z.string().min(1).max(2048), externalAccountId: identifier, externalNumberId: identifier }),
  z.object({ intent: z.literal("disconnect") }),
]);

export const connectionAnswerSchema = z.discriminatedUnion("intent", [
  z.object({ intent: z.literal("connect"), result: z.enum(["connected", "number_taken", "failed"]) }),
  z.object({ intent: z.literal("disconnect"), result: z.enum(["disconnected", "failed"]) }),
]);
export type ConnectionAnswer = z.infer<typeof connectionAnswerSchema>;
