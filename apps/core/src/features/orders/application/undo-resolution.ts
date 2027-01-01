import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { pendingLife, type ChatPendings } from "@core/src/features/orders/domain/chat-pendings";
import { limitRestored } from "@core/src/features/orders/domain/message-changes";
import type { CompanyId, ContactId, OrderId } from "@core/src/features/orders/domain/order";
import type { PendingResolution, PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";
import type { ChatMemory } from "@core/src/features/orders/application/apply-chat-message";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";
import { lockPendings, type ChoiceMessage, type LockedPendingsDependencies } from "@core/src/features/orders/application/pending-choice";
import type { UndoMessageError, UndoMessageInput } from "@core/src/features/orders/application/undo-message-changes";
import { readPendingLifeFacts } from "@core/src/features/orders/application/pending-life-facts";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
export type UndoResolutionError = UndoMessageError | Readonly<{ code: "RESOLUTION_NOT_FOUND"; message: string }>;

export type UndoneResolution = Readonly<{
  resolutionId: PendingResolutionId;
  /** Null when the undo wrote nothing here: a repeat, or an added product, which the undo of its changes reports. */
  declined: null | Readonly<{ orderId: OrderId | null; pendingsEnded: number }>;
}>;

export type UndoResolutionDependencies = LockedPendingsDependencies & Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, UndoResolutionError>>) => Promise<Result<T, UndoResolutionError>>;
  findResolution: (id: PendingResolutionId) => Promise<Result<PendingResolution | null, PersistenceError | InvalidStoredData>>;
  findSourceMessage: (id: PendingResolution["messageId"]) => Promise<Result<(ChoiceMessage & Readonly<{ contactId: ContactId }>) | null, PersistenceError | InvalidStoredData>>;
  undoMessageChanges: (input: UndoMessageInput, access: OrderAccess) => Promise<Result<unknown, UndoMessageError>>;
  saveChatPendings: (chatId: ChoiceMessage["chatId"], pendings: ChatPendings, memory: ChatMemory) => Promise<Result<null, PersistenceError | InvalidStoredData>>;
  markResolutionUndone: (id: PendingResolutionId, at: Date) => Promise<Result<null, PersistenceError>>;
}>;

const notFound = { code: "RESOLUTION_NOT_FOUND", message: "The choice does not exist" } as const;

/** Undoes one choice: an added product leaves as a message's changes do, and a declined pending returns while it would still be alive. */
export async function undoResolution(resolutionId: PendingResolutionId, access: OrderAccess, deps: UndoResolutionDependencies): Promise<Result<UndoneResolution, UndoResolutionError>> {
  const found = await deps.findResolution(resolutionId);
  if (!found.success) return found;
  const resolution = found.data;
  if (!resolution) return err(notFound);
  if (resolution.undoneAt) return ok({ resolutionId, declined: null });
  if (resolution.result.kind === "added") {
    const undone = await deps.undoMessageChanges({ orderId: resolution.result.orderId, sourceId: resolutionId }, access);
    if (undone.success) return ok({ resolutionId, declined: null });
    return err(undone.error.code === "MESSAGE_CHANGES_NOT_FOUND" || undone.error.code === "ORDER_NOT_FOUND" ? notFound : undone.error);
  }
  return returnDeclined(resolution, resolution.result.orderId, access, deps);
}

async function returnDeclined(resolution: PendingResolution, orderId: OrderId | null, access: OrderAccess, deps: UndoResolutionDependencies):
  Promise<Result<UndoneResolution, UndoResolutionError>> {
  const message = await deps.findSourceMessage(resolution.messageId);
  if (!message.success) return message;
  if (!message.data || message.data.companyId !== access.companyId) return err(notFound);
  const { chatId } = message.data;
  const choiceMessage = message.data;
  return deps.transaction(access.companyId, async () => {
    const locked = await lockPendings(choiceMessage, deps);
    if (!locked.success) return locked;
    // Read again under the lock: another request may have undone it.
    const current = await deps.findResolution(resolution.id);
    if (!current.success) return current;
    if (!current.data || current.data.undoneAt) return ok<UndoneResolution>({ resolutionId: resolution.id, declined: null });
    const openedSince = await deps.findChatOrdersOpenedSince(chatId, new Date(Math.min(...current.data.pendingsBefore.map((pending) => pending.lastChangedAt.getTime()))));
    if (!openedSince.success) return openedSince;
    const facts = await readPendingLifeFacts(current.data.pendingsBefore, locked.data.target, openedSince.data, locked.data.closing, deps.findDocumentClosedOrderIds);
    if (!facts.success) return facts;
    const life = pendingLife({ pendings: current.data.pendingsBefore }, facts.data, locked.data.now, deps.pendingTtlMs);
    if (life.ended.length > 0 || life.held.length > 0) return err<UndoResolutionError>({ code: "UNDO_REFUSED", message: "The pending would no longer be alive", reason: "order_moved_on" });
    const returned = new Set(life.alive.map((pending) => pending.id));
    const others = [...locked.data.life.alive.filter((pending) => !returned.has(pending.id)), ...locked.data.life.held];
    const { restored, remaining, ended } = limitRestored(others, life.alive, new Set(locked.data.life.held.map(({ id }) => id)));
    const saved = await deps.saveChatPendings(chatId, { pendings: [...remaining, ...restored], readyRemembered: locked.data.stored.readyRemembered || current.data.readyBefore }, locked.data.memory);
    if (!saved.success) return saved;
    const marked = await deps.markResolutionUndone(resolution.id, locked.data.now);
    if (!marked.success) return marked;
    return ok<UndoneResolution>({ resolutionId: resolution.id, declined: { orderId, pendingsEnded: ended } });
  });
}
