import type { CompanyId } from "@shared/identity";
import { composeReplyText, type ChatLine, type ComposeReplyTextDependencies, type ReplyText } from "@core/src/features/automatic-replies/application/write-reply";
import type { BuyerReplyId } from "@core/src/features/automatic-replies/application/reply-sender";
import type { ReplyContent } from "@core/src/features/automatic-replies/domain/reply-content";
import type { TakingPurpose } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { TakingContent } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { OutgoingMessage } from "@core/src/features/messaging-connection/domain/outgoing-message";

/** The texts code writes for a taking, given by the composition root. */
export type TakingTexts = Readonly<{
  /** What opens a message, the only part an AI may word; then data, amounts and payment. */
  head: (content: TakingContent, purpose: TakingPurpose) => string;
  tail: (content: TakingContent, purpose: TakingPurpose) => string;
  text: (content: TakingContent, purpose: TakingPurpose) => string;
  message: (replyId: string, content: TakingContent, text: string) => OutgoingMessage;
}>;

export type ComposeTakingTextInput = Readonly<{
  companyId: CompanyId;
  replyId: BuyerReplyId;
  content: TakingContent;
  purpose: TakingPurpose;
  recentChat: readonly ChatLine[];
  buyerText: string;
}>;

/** What the writer and its check know of a taking message: the products and what is still asked of them, never data, amounts or payment. */
const headContent = (content: TakingContent, purpose: TakingPurpose): ReplyContent => ({
  language: content.language,
  changes: purpose === "still_missing" ? [] : content.products.map((line) => ({ ...line, kind: "added" as const })),
  unavailable: [], stillMissing: content.stillMissing, question: content.question, complete: null,
});

/** Names of the buyer's delivery and payment that the writer is never given, so it can never say them. */
const privateNames = ({ list, paymentMethods }: TakingContent): readonly string[] =>
  [...(list?.offers.map((offer) => offer.name) ?? []), ...paymentMethods.map((method) => method.holder)];

/** The text of a taking message: the AI may word the order and its questions; data, amounts and payment are appended as code writes them. */
export async function composeTakingText(input: ComposeTakingTextInput, deps: Omit<ComposeReplyTextDependencies, "fallbackText"> & Readonly<{ texts: TakingTexts }>, signal: AbortSignal): Promise<ReplyText> {
  const { content, purpose } = input;
  const head = deps.texts.head(content, purpose);
  if (!head) return { text: deps.texts.text(content, purpose), writtenBy: "fixed" };
  const written = await composeReplyText({ companyId: input.companyId, replyId: input.replyId, content: headContent(content, purpose), recentChat: input.recentChat,
    buyerText: input.buyerText }, {
    ...deps,
    findCatalogTerms: async (companyId, text) => {
      const terms = await deps.findCatalogTerms(companyId, text);
      return terms.success ? { success: true, data: { ...terms.data, productNames: [...terms.data.productNames, ...privateNames(content)] } } : terms;
    },
    fallbackText: () => head,
  }, signal);
  return { ...written, text: [written.text, deps.texts.tail(content, purpose)].filter(Boolean).join(" ") };
}
