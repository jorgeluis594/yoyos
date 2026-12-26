import type { ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import { isRecognized, type ChatPending } from "@core/src/features/orders/domain/chat-pendings";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import type { SuggestedQuestion } from "@core/src/features/orders/domain/suggested-question";
import { questionOfPending } from "@core/src/features/orders/application/load-order-review";
import type { ProductId } from "@core/src/features/products/domain/product";

type ProductNames = Parameters<typeof questionOfPending>[1] extends ReadonlyMap<ProductId, infer Names> ? Names : never;

const storedQuestions = (outcomes: ChatMessageOutcomes | null) => (outcomes ?? []).flatMap((outcome) => (outcome.kind === "questions" ? outcome.questions : []));

/** The language of the questions the message left; null when it left none and the company's country decides. */
export const storedLanguageOf = (outcomes: ChatMessageOutcomes | null): BuyerLanguage | null => storedQuestions(outcomes)[0]?.language ?? null;

/**
 * The question the seller may send about a pending. An unrecognized photo asks what its message already suggested; a text asks for the name;
 * the others ask for what is still missing.
 */
export function pendingQuestion(pending: ChatPending, outcomes: ChatMessageOutcomes | null, names: ReadonlyMap<ProductId, ProductNames>, language: BuyerLanguage): SuggestedQuestion {
  if (isRecognized(pending)) return { ...questionOfPending(pending, names).question, language };
  if (pending.subject.kind === "unrecognized" && pending.subject.source === "text") return { language, kind: "text_product_name" };
  const stored = storedQuestions(outcomes).find((question) => question.kind === "photo_product_name" || question.kind === "photo_which_product");
  return { language, kind: stored?.kind === "photo_which_product" ? "photo_which_product" : "photo_product_name" };
}
