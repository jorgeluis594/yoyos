import { z } from "zod";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ChangeVerdict } from "@core/src/features/orders/domain/message-changes";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { MatchConfidence } from "@core/src/features/products/domain/image-identification";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { CropBox, ScreenshotCandidate, ScreenshotChoice, ScreenshotReading } from "@core/src/features/products/domain/screenshot-reading";

/** What Yoyos did with the screenshot, apart from what the model answered. `failed`: the locator or the chooser gave no usable answer. */
export type ScreenshotCaseDecision = "chosen" | "between" | "none" | "several" | "not_product" | "failed";

/** One screenshot read, as it is kept for 90 days. The image and the caption stay in the message; the crop is only its box. */
export type ScreenshotCase = Readonly<{
  messageId: ChatMessageId;
  chatId: ChatId;
  orderId: OrderId | null;
  pendingId: ChatPendingId | null;
  decision: ScreenshotCaseDecision;
  chosenProductId: ProductId | null;
  /** Of the applied pick; null otherwise. */
  confidence: number | null;
  /** The model's answer as it came: a product with its confidence even under the threshold, the ids of a doubt, or none. Null without a choose call. */
  choice: ScreenshotChoice | null;
  box: CropBox | null;
  locatedTags: readonly string[];
  candidates: readonly ScreenshotCandidate[];
  calls: readonly ModelCallSummary[];
  costUsd: number | null;
  durationMs: number;
  taxonomyVersion: string;
  messageAt: Date;
  expiresAt: Date;
}>;

/** What a stored case adds later: the facts the seller's and the buyer's next steps wrote. */
export type StoredScreenshotCase = ScreenshotCase & Readonly<{ resolvedProductId: ProductId | null; correctedProductId: ProductId | null }>;

const uuid = z.uuid();
const productId = uuid.transform((value) => value as ProductId);
const callSchema = z.strictObject({
  step: z.enum(["tag_level", "tag_values", "locate", "choose"]), model: z.string(),
  usage: z.strictObject({ inputTokens: z.number(), outputTokens: z.number() }).nullable(), costUsd: z.number().nullable(), durationMs: z.number(), attempts: z.number().int(),
});
const candidateSchema = z.strictObject({
  productId, sources: z.tuple([z.enum(["image", "tags_name", "recent", "asked"])], z.enum(["image", "tags_name", "recent", "asked"])),
  imageDistance: z.number().nullable(), nameScore: z.number().nullable(), tagMatches: z.number().int(),
});
const choiceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("product"), productId, confidence: z.number().transform((value) => value as MatchConfidence) }),
  z.strictObject({ kind: z.literal("between"), productIds: z.tuple([productId, productId], productId) }),
  z.strictObject({ kind: z.literal("none") }),
]);
const boxSchema = z.strictObject({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });

/** Strict schemas of the JSON columns, parsed on write and on read: invalid stored data is never printed. */
export const screenshotCaseJson = {
  calls: z.array(callSchema), candidates: z.array(candidateSchema), choice: choiceSchema, box: boxSchema,
} as const;

/** What the case reads of a photo identification: the structural subset of the products cascade's result, so the domain depends on no application type. */
export type CaseIdentification =
  | Readonly<{ kind: "found"; method: "qr"; items: readonly unknown[]; unknownCodes: readonly unknown[] }>
  | Readonly<{ kind: "found"; method: "visual"; productId: ProductId; confidence: MatchConfidence }>
  | Readonly<{ kind: "between"; productIds: readonly ProductId[] }>
  | Readonly<{ kind: "not_found"; reason: string }>
  | Readonly<{ kind: "not_product" }>;

/** The case decision of an identification result; null for a QR hit, which is no screenshot. */
export function caseDecisionOf(identification: CaseIdentification): ScreenshotCaseDecision | null {
  switch (identification.kind) {
    case "found": return identification.method === "visual" ? "chosen" : null;
    case "between": return "between";
    case "not_product": return "not_product";
    case "not_found": return identification.reason === "several_products" ? "several" : identification.reason === "invalid_answer" ? "failed" : "none";
  }
}

const sumOrNull = (values: readonly (number | null)[]): number | null =>
  values.reduce<number | null>((sum, value) => (value === null ? sum : (sum ?? 0) + value), null);

const dayMs = 24 * 60 * 60 * 1000;

export type BuildScreenshotCaseInput = Readonly<{
  messageId: ChatMessageId; chatId: ChatId; orderId: OrderId | null; pendingId: ChatPendingId | null; messageAt: Date;
  reading: ScreenshotReading; identification: CaseIdentification; taxonomyVersion: string; retentionDays: number;
}>;

/** The case of a screenshot read, or null when its result is no screenshot case (a QR hit). */
export function buildScreenshotCase(input: BuildScreenshotCaseInput): ScreenshotCase | null {
  const decision = caseDecisionOf(input.identification);
  if (!decision) return null;
  const { reading, identification } = input;
  const chosen = decision === "chosen" && identification.kind === "found" && identification.method === "visual" ? identification : null;
  return {
    messageId: input.messageId, chatId: input.chatId, orderId: input.orderId, pendingId: input.pendingId, decision,
    chosenProductId: chosen ? chosen.productId : null, confidence: chosen ? chosen.confidence : null,
    choice: reading.choice, box: reading.location?.kind === "located" ? reading.location.box : null,
    locatedTags: reading.location?.kind === "located" ? reading.location.tags : [],
    candidates: reading.candidates, calls: reading.calls, costUsd: sumOrNull(reading.calls.map((call) => call.costUsd)), durationMs: Math.round(reading.durationMs),
    taxonomyVersion: input.taxonomyVersion, messageAt: input.messageAt, expiresAt: new Date(input.messageAt.getTime() + input.retentionDays * dayMs),
  };
}

/** The seller's judgement of a sure pick, or whether a later message settled a doubt; null while nothing judged the case or when the decision has no label. */
export type CaseLabel = "kept" | "corrected" | "resolved";

/**
 * The single rule from verdicts to labels. `kept`, `quantity_changed` and `not_reviewed` (the order completed) count as kept; `removed` and `undone` as corrected.
 * A doubt is resolved when a later message completed its pending with a product; a doubt the seller settled by hand stays unlabelled.
 */
export function caseLabel(decision: ScreenshotCaseDecision, verdict: ChangeVerdict | null, resolvedProductId: ProductId | null): CaseLabel | null {
  if (decision === "between") return resolvedProductId ? "resolved" : null;
  if (decision !== "chosen" || verdict === null) return null;
  return verdict === "removed" || verdict === "undone" ? "corrected" : "kept";
}

/** The products of new lines that the order did not have before; one product with several new variants counts once. */
export function addedProductIds(before: ReadonlySet<ProductId>, added: readonly ProductId[]): readonly ProductId[] {
  return [...new Set(added)].filter((id) => !before.has(id));
}

/** One group of the report's aggregate: counts only. `band` is the lower bound of the confidence band of an under-threshold pick (0 holds every pick under 0.5), null for any other case. */
export type ScreenshotCountRow = Readonly<{
  decision: ScreenshotCaseDecision; verdict: ChangeVerdict | null; resolved: boolean; band: number | null; cases: number; costUsdSum: number | null; durationMsSum: number;
}>;

/** The confidence bands of the picks under the threshold: «under 0.5» (0), then 0.50 to 0.75 by 0.05. */
export const confidenceBands: readonly number[] = [0, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75];

export type ScreenshotCaseSummary = Readonly<{
  screenshots: number;
  surePicks: Readonly<{ total: number; kept: number; corrected: number; unlabelled: number }>;
  doubts: Readonly<{ total: number; resolved: number }>;
  handOffs: Readonly<{ none: number; several: number }>;
  notProduct: number;
  /** The locator or the chooser gave no usable answer; the buyer was told the product was not recognized. */
  failed: number;
  /** Cases where the model picked a product under the threshold, so Yoyos applied none. A model `between` or `none` is in no band. */
  underThreshold: Readonly<{ total: number; bands: readonly Readonly<{ band: number; cases: number }>[] }>;
  meanCostUsd: number | null;
  meanDurationMs: number | null;
}>;

export function summarizeScreenshotCases(rows: readonly ScreenshotCountRow[]): ScreenshotCaseSummary {
  const total = (keep: (row: ScreenshotCountRow) => boolean) => rows.filter(keep).reduce((sum, row) => sum + row.cases, 0);
  const sure = (label: CaseLabel | null) => total((row) => row.decision === "chosen" && caseLabel(row.decision, row.verdict, null) === label);
  const bands = confidenceBands.map((band) => ({ band, cases: total((row) => row.band === band) }));
  const screenshots = total(() => true);
  const costed = rows.filter((row) => row.costUsdSum !== null);
  return {
    screenshots,
    surePicks: { total: total((row) => row.decision === "chosen"), kept: sure("kept"), corrected: sure("corrected"), unlabelled: sure(null) },
    doubts: { total: total((row) => row.decision === "between"), resolved: total((row) => row.decision === "between" && row.resolved) },
    handOffs: { none: total((row) => row.decision === "none"), several: total((row) => row.decision === "several") },
    notProduct: total((row) => row.decision === "not_product"),
    failed: total((row) => row.decision === "failed"),
    underThreshold: { total: bands.reduce((sum, { cases }) => sum + cases, 0), bands },
    meanCostUsd: costed.length === 0 ? null : costed.reduce((sum, row) => sum + (row.costUsdSum ?? 0), 0) / costed.reduce((sum, row) => sum + row.cases, 0),
    meanDurationMs: screenshots === 0 ? null : rows.reduce((sum, row) => sum + row.durationMsSum, 0) / screenshots,
  };
}
