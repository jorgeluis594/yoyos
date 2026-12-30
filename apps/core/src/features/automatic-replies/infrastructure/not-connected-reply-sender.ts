import { ok } from "@shared/functional";
import type { ReplySender } from "@core/src/features/automatic-replies/application/reply-sender";

/** The sender of production until the official connection exists: nothing is connected, so nothing leaves. */
export const notConnectedReplySender: ReplySender = {
  connectionState: async () => ok("not_connected"),
  send: async () => ({ kind: "not_sent", reason: "disconnected", retryable: false }),
};
