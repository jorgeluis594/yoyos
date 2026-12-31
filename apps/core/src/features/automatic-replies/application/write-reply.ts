import type { CompanyId } from "@shared/identity";
import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import { checkDraft, draftText, type CheckFailure, type DraftSentence } from "@core/src/features/automatic-replies/domain/check-draft";
import type { ReplyContent } from "@core/src/features/automatic-replies/domain/reply-content";
import type { BuyerReplyId } from "@core/src/features/automatic-replies/application/reply-sender";
import { log } from "@core/src/shared/infrastructure/logger";

type CatalogError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

/** Names as the store wrote them. */
export type CatalogTerms = Readonly<{ productNames: readonly string[]; values: readonly string[] }>;
/**
 * Every product name and every variant value of the company's catalog that appears in the text, without regard to case or accents, however
 * short the value («S», «38»). A name or value that is missing here can be said by the AI without being noticed.
 */
export type FindCatalogTerms = (companyId: CompanyId, text: string) => Promise<Result<CatalogTerms, CatalogError>>;

export type ChatLine = Readonly<{ from: "buyer" | "store"; text: string }>;

export type WriterInput = Readonly<{
  /** The writer only learns that the total and the link exist: core puts both. */
  content: Omit<ReplyContent, "complete"> & Readonly<{ complete: boolean }>;
  recentChat: readonly ChatLine[];
  buyerText: string;
}>;
export type WriterError = Readonly<{ code: "WRITER_UNAVAILABLE" | "INVALID_WRITER_ANSWER" | "DEADLINE_EXCEEDED"; message: string }>;
export type WrittenDraft = Readonly<{
  sentences: readonly DraftSentence[];
  model: string;
  usage: Readonly<{ inputTokens: number; outputTokens: number }> | null;
  costUsd: number | null;
}>;
export type WriteReply = (input: WriterInput, signal: AbortSignal) => Promise<Result<WrittenDraft, WriterError>>;

export type ComposeReplyTextDependencies = Readonly<{
  writeReply: WriteReply;
  findCatalogTerms: FindCatalogTerms;
  /** `fixedReplyText` of the content. */
  fallbackText: (content: ReplyContent) => string;
  /** The amount format of the fixed text, so the AI's text and the fixed one write the total alike. */
  formatAmount: (amount: Money) => string;
  now?: () => number;
}>;
export type ComposeReplyTextInput = Readonly<{
  companyId: CompanyId;
  replyId: BuyerReplyId;
  content: ReplyContent;
  recentChat: readonly ChatLine[];
  buyerText: string;
}>;
export type ReplyText = Readonly<{ text: string; writtenBy: "ai" | "fixed" }>;

type CheckedFailure = CheckFailure["code"] | "CATALOG_UNREAD";

type Checked = Readonly<{ text: string }> | Readonly<{ failure: CheckedFailure }>;

async function checkedText(draft: WrittenDraft, { companyId, content }: ComposeReplyTextInput, deps: ComposeReplyTextDependencies): Promise<Checked> {
  const terms = await deps.findCatalogTerms(companyId, draftText(draft.sentences));
  // Without the catalog, another product or value cannot be ruled out.
  if (!terms.success) return { failure: "CATALOG_UNREAD" };
  const checked = checkDraft(draft.sentences, content, [...terms.data.productNames, ...terms.data.values], deps.formatAmount);
  return checked.success ? { text: checked.data } : { failure: checked.error.code };
}

/** A reply that says what was paid, or does not ask to confirm, is core's alone: the writer only knows how to ask for a confirmation. */
const isFixedOnly = ({ complete }: ReplyContent) => complete !== null && (complete.payment !== null || complete.linkPurpose !== "confirm");

/** The text of a reply: the AI's when it passes the check, the fixed one in any other case, so the buyer always gets an answer. */
export async function composeReplyText(input: ComposeReplyTextInput, deps: ComposeReplyTextDependencies, signal: AbortSignal): Promise<ReplyText> {
  const now = deps.now ?? Date.now;
  const started = now();
  const { content } = input;
  const written = isFixedOnly(content) ? null
    : await deps.writeReply({ content: { ...content, complete: content.complete !== null }, recentChat: input.recentChat, buyerText: input.buyerText }, signal);
  const checked = written?.success ? await checkedText(written.data, input, deps) : null;
  const result: ReplyText = checked && "text" in checked ? { text: checked.text, writtenBy: "ai" } : { text: deps.fallbackText(content), writtenBy: "fixed" };
  log.info({ event: "buyer_reply_written", companyId: input.companyId, replyId: input.replyId, writtenBy: result.writtenBy,
    checkFailure: checked && "failure" in checked ? checked.failure : undefined, writerError: written && !written.success ? written.error.code : undefined,
    model: written?.success ? written.data.model : undefined, inputTokens: written?.success ? written.data.usage?.inputTokens : undefined,
    outputTokens: written?.success ? written.data.usage?.outputTokens : undefined, costUsd: written?.success ? written.data.costUsd : undefined,
    durationMs: Math.max(0, now() - started) }, "buyer_reply_written");
  return result;
}
