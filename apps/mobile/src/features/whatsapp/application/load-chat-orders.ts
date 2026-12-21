import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { ChatOrders, OrderMark } from "@mobile/features/whatsapp/domain/chat-orders";
import type { ChatOrdersApi } from "@mobile/features/whatsapp/infrastructure/chat-orders-api";

/** Core answers for 100 messages per call. */
const batchSize = 100;

export type LoadChatOrdersDeps = Readonly<{
  api: Pick<ChatOrdersApi, "findChatOrders">;
  debug?: (event: string, detail?: Readonly<Record<string, string | number | boolean | null>>) => void;
}>;

/** `failed` holds the ids of the batches that failed after the first: the caller keeps the marks it already had for them. */
export type LoadedChatOrders = Readonly<{ orders: ChatOrders; failed: ReadonlySet<string> }>;

/**
 * The marks of the given core message ids (incoming synced messages of one conversation's account, newest first) and the
 * chat's order in progress, which comes from the first batch: the newest messages.
 */
export function loadChatOrders(deps: LoadChatOrdersDeps) {
  return async (coreMessageIds: readonly string[]): Promise<Result<LoadedChatOrders, TransportError>> => {
    if (coreMessageIds.length === 0) return ok({ orders: { marks: new Map(), orderInProgress: null }, failed: new Set() });
    const marks = new Map<string, OrderMark>();
    const failed = new Set<string>();
    let orderInProgress: ChatOrders["orderInProgress"] = null;
    for (let at = 0; at < coreMessageIds.length; at += batchSize) {
      const batch = coreMessageIds.slice(at, at + batchSize);
      const answer = await deps.api.findChatOrders(batch);
      if (!answer.success) {
        deps.debug?.("chat_orders_refresh_failed", { errorCode: answer.error.code });
        // Without the first batch there is no strip to show, so the whole refresh failed.
        if (at === 0) return err(answer.error);
        for (const id of batch) failed.add(id);
        continue;
      }
      if (at === 0) orderInProgress = answer.data.orderInProgress;
      for (const [id, mark] of answer.data.marks) marks.set(id, mark);
    }
    return ok({ orders: { marks, orderInProgress }, failed });
  };
}
