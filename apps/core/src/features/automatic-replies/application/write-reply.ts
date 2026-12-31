import { ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import { checkDraft, uncoveredWords, type CheckFailure, type DraftSentence } from "@core/src/features/automatic-replies/domain/check-draft";
import type { ReplyContent } from "@core/src/features/automatic-replies/domain/reply-content";
import type { BuyerReplyId } from "@core/src/features/automatic-replies/application/reply-sender";
import { log } from "@core/src/shared/infrastructure/logger";

type CatalogError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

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
  /** The names of the catalog's products that match these words. */
  findCatalogNames: (words: string) => Promise<Result<readonly string[], CatalogError>>;
  /** `fixedReplyText` of the content. */
  fallbackText: (content: ReplyContent) => string;
  /** `replyAmount`, so the AI's text and the fixed one write the total alike. */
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

async function checkedText(draft: WrittenDraft, content: ReplyContent, deps: ComposeReplyTextDependencies): Promise<Checked> {
  const words = uncoveredWords(draft.sentences, content);
  const names = words ? await deps.findCatalogNames(words) : ok([]);
  // Without the catalog, another product cannot be ruled out.
  if (!names.success) return { failure: "CATALOG_UNREAD" };
  const checked = checkDraft(draft.sentences, content, names.data, deps.formatAmount);
  return checked.success ? { text: checked.data } : { failure: checked.error.code };
}

/** The text of a reply: the AI's when it passes the check, the fixed one in any other case, so the buyer always gets an answer. */
export async function composeReplyText(input: ComposeReplyTextInput, deps: ComposeReplyTextDependencies, signal: AbortSignal): Promise<ReplyText> {
  const now = deps.now ?? Date.now;
  const started = now();
  const { content } = input;
  const written = await deps.writeReply({ content: { ...content, complete: content.complete !== null }, recentChat: input.recentChat, buyerText: input.buyerText }, signal);
  const checked = written.success ? await checkedText(written.data, content, deps) : null;
  const result: ReplyText = checked && "text" in checked ? { text: checked.text, writtenBy: "ai" } : { text: deps.fallbackText(content), writtenBy: "fixed" };
  log.info({ event: "buyer_reply_written", companyId: input.companyId, replyId: input.replyId, writtenBy: result.writtenBy,
    checkFailure: checked && "failure" in checked ? checked.failure : undefined, writerError: written.success ? undefined : written.error.code,
    model: written.success ? written.data.model : undefined, inputTokens: written.success ? written.data.usage?.inputTokens : undefined,
    outputTokens: written.success ? written.data.usage?.outputTokens : undefined, costUsd: written.success ? written.data.costUsd : undefined,
    durationMs: Math.max(0, now() - started) }, "buyer_reply_written");
  return result;
}
