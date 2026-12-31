import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import type { AskId, ChatPending, ChatPendingId, ChatPendings, PendingAsk, PendingSubject } from "@core/src/features/orders/domain/chat-pendings";
import type { CompanyId } from "@core/src/features/orders/domain/order";
import { resolveVariant } from "@core/src/features/orders/domain/pending-transitions";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import type { SuggestedQuestion } from "@core/src/features/orders/domain/suggested-question";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ChatMemory } from "@core/src/features/orders/application/apply-chat-message";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";
import { alivePending, findChoiceMessage, lockPendings, type ChoiceMessage, type LockedPendings, type LockedPendingsDependencies, type PendingChoiceError } from "@core/src/features/orders/application/pending-choice";
import { pendingQuestion, storedLanguageOf } from "@core/src/features/orders/application/pending-question";
import type { questionOfPending } from "@core/src/features/orders/application/load-order-review";
import { keepHeld } from "@core/src/features/orders/domain/chat-pendings";

export type AskAboutPendingInput = Readonly<{ askId: AskId; messageId: ChatMessageId; pendingId: ChatPendingId; revision: Date; productId: ProductId | null }>;

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
export type AskAboutPendingError = PendingChoiceError | Readonly<{ code: "INVALID_INPUT" | "PRODUCT_NOT_FOUND"; message: string }>;

export type AskedPending = Readonly<{
  question: SuggestedQuestion;
  /** Null for a repeat, which wrote nothing. */
  written: null | Readonly<{ chatId: ChoiceMessage["chatId"]; subject: PendingSubject["kind"] }>;
}>;

export type AskAboutPendingDependencies = LockedPendingsDependencies & Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, AskAboutPendingError>>) => Promise<Result<T, AskAboutPendingError>>;
  findSourceMessage: (id: ChatMessageId) => Promise<Result<ChoiceMessage | null, PersistenceError | InvalidStoredData>>;
  /** The chat's last question that named a product; a chat holds one. */
  findChatLastAsk: (chatId: ChoiceMessage["chatId"]) => Promise<Result<PendingAsk | null, PersistenceError | InvalidStoredData>>;
  saveChatLastAsk: (chatId: ChoiceMessage["chatId"], ask: PendingAsk) => Promise<Result<null, PersistenceError>>;
  saveChatPendings: (chatId: ChoiceMessage["chatId"], pendings: ChatPendings, memory: ChatMemory) => Promise<Result<null, PersistenceError | InvalidStoredData>>;
  findProductsForReading: (ids: readonly ProductId[]) => Promise<Result<readonly ProductForReading[], PersistenceError | InvalidStoredData>>;
  findOutcome: (messageId: ChatMessageId) => Promise<Result<Readonly<{ outcomes: ChatMessageOutcomes }> | null, PersistenceError | InvalidStoredData>>;
  findProductNames: (ids: readonly ProductId[]) => Promise<Result<Parameters<typeof questionOfPending>[1], PersistenceError>>;
  /** The language of the company's country, for a message that suggested no question. */
  findBuyerLanguage: (companyId: CompanyId) => Promise<Result<BuyerLanguage, PersistenceError | InvalidStoredData>>;
}>;

/**
 * The question a seller sends about a pending, saving what they took it to be: the named product, or that they asked for the name. The ask id
 * makes a retry answer the same without writing.
 */
export async function askAboutPending(input: AskAboutPendingInput, access: OrderAccess, deps: AskAboutPendingDependencies): Promise<Result<AskedPending, AskAboutPendingError>> {
  const message = await findChoiceMessage(input.messageId, access.companyId, deps.findSourceMessage);
  if (!message.success) return message;
  return deps.transaction(access.companyId, async () => {
    const locked = await lockPendings(message.data, deps);
    if (!locked.success) return locked;
    const repeated = await repeatedAsk(input, message.data, locked.data, deps);
    if (!repeated.success) return repeated;
    if (repeated.data) return questionFor(repeated.data, access.companyId, null, deps);
    const pending = await alivePending(locked.data, input.pendingId, input.revision, deps);
    if (!pending.success) return pending;
    const ask: PendingAsk = { id: input.askId, pendingId: input.pendingId, at: locked.data.now };
    const asked = await askedPending(pending.data, input.productId, ask, deps);
    if (!asked.success) return asked;
    const { pendings } = keepHeld(locked.data.life.alive.map((candidate) => (candidate.id === asked.data.id ? asked.data : candidate)), locked.data.life.held);
    const saved = await deps.saveChatPendings(message.data.chatId, { ...locked.data.stored, pendings }, locked.data.memory);
    if (!saved.success) return saved;
    if (input.productId) {
      const remembered = await deps.saveChatLastAsk(message.data.chatId, ask);
      if (!remembered.success) return remembered;
    }
    return questionFor(asked.data, access.companyId, { chatId: message.data.chatId, subject: asked.data.subject.kind }, deps);
  });
}

/** The pending of this ask when it was already saved and nothing changed it since. */
async function repeatedAsk(input: AskAboutPendingInput, message: ChoiceMessage, locked: LockedPendings, deps: AskAboutPendingDependencies):
  Promise<Result<ChatPending | null, PersistenceError | InvalidStoredData>> {
  const pending = locked.life.alive.find(({ id }) => id === input.pendingId);
  if (!pending) return ok(null);
  const last = pending.subject.kind === "unrecognized" ? ok(pending.subject.asked) : await deps.findChatLastAsk(message.chatId);
  if (!last.success) return last;
  const same = last.data?.id === input.askId && last.data.pendingId === pending.id && last.data.at.getTime() === pending.lastChangedAt.getTime();
  return ok(same ? pending : null);
}

async function askedPending(pending: ChatPending, productId: ProductId | null, ask: PendingAsk, deps: AskAboutPendingDependencies): Promise<Result<ChatPending, AskAboutPendingError>> {
  if (!productId) {
    if (pending.subject.kind !== "unrecognized") return err({ code: "INVALID_INPUT", message: "A product is needed" });
    return ok({ ...pending, subject: { ...pending.subject, asked: ask }, lastChangedAt: ask.at });
  }
  const products = await deps.findProductsForReading([productId]);
  if (!products.success) return products;
  const product = products.data.find((candidate) => candidate.productId === productId);
  if (!product?.sellable || product.hidden) return err({ code: "PRODUCT_NOT_FOUND", message: "The product is not offered" });
  // Only the known values the product offers stay.
  return ok({ ...pending, subject: { kind: "variant", productId }, known: resolveVariant(product, pending.known, []).known, lastChangedAt: ask.at });
}

async function questionFor(pending: ChatPending, companyId: CompanyId, written: AskedPending["written"], deps: AskAboutPendingDependencies):
  Promise<Result<AskedPending, PersistenceError | InvalidStoredData>> {
  const stored = await deps.findOutcome(pending.sourceMessageId);
  if (!stored.success) return stored;
  const outcomes = stored.data?.outcomes ?? null;
  const language = storedLanguageOf(outcomes);
  const fallback = language ? ok(language) : await deps.findBuyerLanguage(companyId);
  if (!fallback.success) return fallback;
  const names = await deps.findProductNames(pending.subject.kind === "variant" ? [pending.subject.productId] : pending.subject.kind === "product" ? pending.subject.candidates : []);
  if (!names.success) return names;
  return ok({ question: pendingQuestion(pending, outcomes, names.data, fallback.data), written });
}
