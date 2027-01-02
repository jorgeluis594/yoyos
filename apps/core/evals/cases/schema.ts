import { z } from "zod";
import { assertKnownProducts, committedCatalog, variantsCatalog, isPartOfAVariant, variantOfCatalog, type EvalCatalog } from "@core/evals/fixtures/catalog";
import { sellerNoticeKinds } from "@core/src/features/orders/domain/seller-notice";
import { maxChatPendings, maxPendingCandidates } from "@core/src/features/orders/domain/chat-pendings";
import type { ChatMessageOutcome } from "@core/src/features/orders/domain/chat-message-outcome";

/**
 * Eval cases are plain data validated here. `criterion` is the scope item agreed with the founder:
 * 1 reading, 2 non-product photos, 4 argument extraction, 5 visual identification. Conversations have none.
 */

/** A product key of the loaded catalog; `parseCases` checks it against the catalog the cases run on. */
export const productKey = z.string().min(1);
const attributes = z.record(z.string(), z.string());

export const passes = ["interpretation", "image", "end_to_end", "conversation"] as const;
export type EvalPass = (typeof passes)[number];

/** Outcome kinds of `orders/domain/chat-message-outcome.ts`. */
export const outcomeKinds = ["added", "removed", "quantity_lowered", "quantity_changed", "variant_changed", "mentioned_price_set", "ready", "only_item_kept",
  "order_closed", "no_intent", "not_sales", "variant_only", "unnamed_add", "image_with_request", "no_open_order", "not_identified", "not_clear",
  "variant_missing", "variant_not_available", "asked_variant_not_found", "quantity_above_limit", "unclear_item", "new_order_after_closed", "failed",
  "pending_created", "pending_updated", "pending_completed", "pending_split", "pending_ended", "reader_doubt", "request_not_allowed", "invalid_action",
  "product_not_available", "variant_for_several_pendings", "ready_with_pendings", "caption_not_applied", "payment_requested", "changed_after_link", "questions",
  "handed_over", "seller_returned", "not_handed_over", "payment_captured", "payment_repeated", "capture_without_order", "photo_unknown", "order_after_capture",
  "order_delivered", "delivery_doubt", "no_voucher", "voucher_not_read", "voucher_nothing", "order_shipped", "shipment_doubt"] as const;
export type OutcomeKind = (typeof outcomeKinds)[number];
/**
 * Compile-time check: every outcome kind of the domain can be expected. Kinds named «ambiguous_…» are the one the domain union still
 * holds until it drops it (T6); once it does, this exclusion is empty.
 */
type MissingOutcomeKinds = Exclude<ChatMessageOutcome["kind"], OutcomeKind | Extract<ChatMessageOutcome["kind"], `ambiguous_${string}`>>;
export const everyOutcomeKindIsExpectable: MissingOutcomeKinds extends never ? true : never = true;

export const evalNoticeKinds = sellerNoticeKinds;
export const noticeKind = z.enum(evalNoticeKinds);

const caseBase = {
  id: z.string().regex(/^[a-z0-9-]+(~p\d+)?$/),
  /** What the case exercises: «trap», «greeting», «quantity», «hard-negative»… Reported as `kind:<value>`. */
  kind: z.string().min(1),
  /** Extra groups: `consistency` (run several times), `injection`, `paraphrase`. */
  tags: z.array(z.string()).default([]),
  /** The base case a generated paraphrase rewrites. */
  paraphraseOf: z.string().optional(),
  /** `variants`: the case runs in the second eval company (fixtures/catalog.ts `variantsCatalog`); absent, in the run's catalog. */
  catalog: z.literal("variants").optional(),
};
const base = {
  ...caseBase,
  criterion: z.number().int().min(1).max(5),
  /** Set when the docs allow more than one reading; the judge model also grades the case. */
  ambiguous: z.string().optional(),
};

// Interpretation and end-to-end: a message against an open order.
export const orderLine = z.strictObject({ product: productKey, variant: attributes, quantity: z.number().int().min(1).max(99) });
export type OrderLine = z.output<typeof orderLine>;

const pendingFields = {
  /** Attribute names and values the buyer already gave; the others are still missing. */
  known: attributes.default({}),
  quantity: z.number().int().min(1).max(99).default(1),
};
/**
 * A chat pending seeded before the first message, with catalog product keys: `product` is a named product without its full variant
 * (`known` holds the values already given); `candidates` (2 to `maxPendingCandidates` different products) is a doubtful product.
 */
export const pendingSeed = z.union([
  z.strictObject({ product: productKey, ...pendingFields }),
  z.strictObject({ candidates: z.array(productKey).min(2).max(maxPendingCandidates), ...pendingFields }),
]);
export type PendingSeed = z.output<typeof pendingSeed>;
const pendingSeeds = z.array(pendingSeed).max(maxChatPendings).default([]);

/** The state a chat starts in: its earlier messages (oldest first), the open order, its pendings and whether the order is already closed (paid in full, as `confirm_payment`), besides, sent to the buyer (`sent`) or to be picked up at the store (`pickup`), and an earlier order, paid and sent, that still waits for its delivery. */
const orderState = z.enum(["closed", "sent", "pickup"]);
/** A message the chat already had, from either side: only context for the reader, never applied. */
const earlierMessage = z.strictObject({ from: z.enum(["buyer", "seller"]), text: z.string().min(1) });
export type EarlierMessage = z.output<typeof earlierMessage>;
const startState = { earlier: z.array(earlierMessage).max(12).default([]), order: z.array(orderLine).default([]), pendings: pendingSeeds, orderState: orderState.optional(), earlierOrder: z.array(orderLine).min(1).optional(),
  /** The business issues its documents by itself, so messages are also read for a request of a business one. */
  automaticIssue: z.literal(true).optional() };
const closedNeedsOrder = (start: Readonly<{ order: readonly unknown[]; orderState?: z.output<typeof orderState> }>) => start.orderState === undefined || start.order.length > 0;
const earlierNeedsOrder = (start: Readonly<{ order: readonly unknown[]; earlierOrder?: readonly unknown[] }>) => start.earlierOrder === undefined || start.order.length > 0;
const mentionedPrice = z.strictObject({ amount: z.number().positive(), units: z.number().int().min(1) });
export const finalLine = orderLine.extend({ mentionedPrice: mentionedPrice.nullable().default(null) });
export type FinalLine = z.output<typeof finalLine>;

/** A photo the interpretation pass identifies by hand (`shows`), so only the reader runs. */
const shownPhoto = z.strictObject({ shows: productKey });
const notProductPhoto = z.strictObject({ shows: z.literal("not_product") });
/** A photo the identification matched to nothing (a product the catalog does not have, or no match): the reader is told the photo was not found. */
const notFoundPhoto = z.strictObject({ shows: z.literal("not_found") });
/** A photo file the end-to-end pass reads with the real identification cascade; relative to the photo folder (images/README.md) or to `apps/core`. */
const photoFile = z.strictObject({ file: z.string() });

const messageContent = {
  text: z.string().optional(),
  photo: z.union([notProductPhoto, notFoundPhoto, shownPhoto, photoFile]).optional(),
  caption: z.string().optional(),
};
const hasOneContent = (input: Readonly<{ text?: string; photo?: unknown; caption?: string }>) => (input.text === undefined) !== (input.photo === undefined);
const captionNeedsPhoto = (input: Readonly<{ photo?: unknown; caption?: string }>) => input.caption === undefined || input.photo !== undefined;

export const messageInput = z.strictObject({
  ...messageContent,
  /** The chat's open order before the message; empty means the chat has no order. `earlier`, `pendings` and `orderState` are the rest of the starting state. */
  ...startState,
}).refine(hasOneContent, "A message is a text or a photo").refine(captionNeedsPhoto, "Only a photo has a caption").refine(closedNeedsOrder, "A closed order needs order lines")
  .refine(earlierNeedsOrder, "An earlier order needs order lines");
export type MessageInput = z.output<typeof messageInput>;

/** A message of a conversation: the chat's earlier messages are the order; the starting state is the conversation's. */
const conversationInput = z.strictObject(messageContent).refine(hasOneContent, "A message is a text or a photo").refine(captionNeedsPhoto, "Only a photo has a caption");

/** The decisions of the stage design (technical design 6.3): what a message's change becomes. */
export const decisionKinds = ["applied", "doubtful", "pending", "urgent", "silent", "notice"] as const;
export type DecisionKind = (typeof decisionKinds)[number];
/** The intent stage's answers a case can state. */
export const intentKinds = ["requests", "no_intent", "not_sales", "unsure"] as const;
export type IntentKind = (typeof intentKinds)[number];

/** What the stages must read, stated only where a case needs it: the intent kind, the extracted fields (attribute or `quantity`, `price`) and the chosen product. */
export const stageExpectation = z.strictObject({
  intent: z.enum(intentKinds).optional(),
  fields: attributes.optional(),
  product: productKey.optional(),
});
export type StageExpectation = z.output<typeof stageExpectation>;

const expectationFields = {
  /** Whether the chat or its latest order keeps a request of a business document after the message; absent is not scored. */
  invoiceRequested: z.boolean().optional(),
  /** The decision the policy must reach; absent means derived from the notice and outcomes (`decisionOf`). */
  decision: z.enum(decisionKinds).optional(),
  stages: stageExpectation.optional(),
  /** Outcome kinds, as a multiset, when stated; `[]` means the message was skipped without an outcome. */
  outcomes: z.array(z.enum(outcomeKinds)).optional(),
  /** The open order after the message; absent means unchanged. */
  order: z.array(finalLine).optional(),
};

/**
 * What a message must leave: the notice kind it sends (`null` is silent) and the order. Message cases may still state outcomes only
 * (notice absent: unscored); conversation steps state the notice, as the rules sheet does (T7 relabels the message cases).
 */
export const messageExpectation = z.strictObject({ ...expectationFields, notice: noticeKind.nullable().optional() })
  .refine((expectation) => expectation.notice !== undefined || expectation.outcomes !== undefined, "An expectation states a notice or outcomes");
export type MessageExpectation = z.output<typeof messageExpectation>;

const stepExpectation = z.strictObject({ ...expectationFields, notice: noticeKind.nullable() });

const messageCase = z.strictObject({
  ...base,
  pass: z.enum(["interpretation", "end_to_end"]),
  input: messageInput,
  /** Acceptable outcomes: the case passes when the result matches any of them. */
  expected: z.array(messageExpectation).min(1),
});

export const imageExpectation = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("found"), product: productKey }),
  z.strictObject({ kind: z.literal("not_product") }),
  z.strictObject({ kind: z.literal("not_found") }),
  /** A doubt between two to four products: the seller picks. */
  z.strictObject({ kind: z.literal("between") }),
]);
export type ImageExpectation = z.output<typeof imageExpectation>;

const imageCase = z.strictObject({
  ...base,
  pass: z.literal("image"),
  /** `caption` is the text the customer sent with the photo; it says where to look. */
  input: z.strictObject({ file: z.string(), caption: z.string().optional() }),
  expected: z.array(imageExpectation).min(1),
});

// Conversation: one chat, its messages in order, with events between them.
const messageStep = z.strictObject({
  input: conversationInput,
  /** What the step must leave, or the list of acceptable outcomes: it passes when the result matches any of them. */
  expected: z.union([stepExpectation, z.array(stepExpectation).min(1)]),
  /** The rules sheet expects this step to repeat the notice of an earlier one for the same product («quiero 2 de esos» after a photo). */
  expectsRepeatNotice: z.literal(true).optional(),
});
export type MessageStep = z.output<typeof messageStep>;
type StepExpectation = z.output<typeof stepExpectation>;

/** The acceptable outcomes of a conversation step, always as a list. */
export function expectationsOfStep({ expected }: Pick<MessageStep, "expected">): readonly [StepExpectation, ...StepExpectation[]] {
  return (Array.isArray(expected) ? expected : [expected]) as [StepExpectation, ...StepExpectation[]];
}

/** Events act on the chat's latest order, through the production use cases, at the conversation's simulated time. */
export const eventStep = z.discriminatedUnion("event", [
  z.strictObject({ event: z.literal("advance_days"), days: z.number().int().min(1).max(60) }),
  z.strictObject({ event: z.literal("cancel_order") }),
  z.strictObject({ event: z.literal("report_payment") }),
  /** `partial`: the payment is half the order total, so the order is neither paid nor stock-deducted and a void reopens it. */
  z.strictObject({ event: z.literal("confirm_payment"), partial: z.literal(true).optional() }),
  z.strictObject({ event: z.literal("void_payment") }),
  z.strictObject({ event: z.literal("deactivate_product"), product: productKey }),
]);
export type EventStep = z.output<typeof eventStep>;

export const isEventStep = (step: ConversationStep): step is EventStep => "event" in step;
export const isMessageStep = (step: ConversationStep): step is MessageStep => !isEventStep(step);

export const minConversationMessages = 2;
export const maxConversationMessages = 4;

const conversationCase = z.strictObject({
  ...caseBase,
  pass: z.literal("conversation"),
  /** The chat's state before the first step: `order` lines, `pendings` and `orderState` (as in a message case's input). */
  ...startState,
  steps: z.array(z.union([messageStep, eventStep])).min(minConversationMessages)
    .refine((steps) => { const messages = steps.filter((step) => !("event" in step)).length; return messages >= minConversationMessages && messages <= maxConversationMessages; },
      `A conversation has ${minConversationMessages} to ${maxConversationMessages} messages`),
}).refine(closedNeedsOrder, "A closed order needs order lines").refine(earlierNeedsOrder, "An earlier order needs order lines");
export type ConversationStep = MessageStep | EventStep;

export const evalCase = z.discriminatedUnion("pass", [messageCase, imageCase, conversationCase]);
export type EvalCase = z.output<typeof evalCase>;
export type EvalCaseInput = z.input<typeof evalCase>;
export type MessageCase = Extract<EvalCase, { pass: "interpretation" | "end_to_end" }>;
export type ImageCase = Extract<EvalCase, { pass: "image" }>;
export type ConversationCase = Extract<EvalCase, { pass: "conversation" }>;

/** The starting state of a message case or conversation; image cases have none. */
function startOf(testCase: EvalCase): Readonly<{ order: readonly OrderLine[]; earlierOrder?: readonly OrderLine[]; pendings: readonly PendingSeed[] }> {
  if (testCase.pass === "image") return { order: [], pendings: [] };
  return testCase.pass === "conversation" ? testCase : testCase.input;
}

const pendingProducts = (pending: PendingSeed): readonly string[] => "product" in pending ? [pending.product] : pending.candidates;

/** Every catalog product a case names, to check them against the catalog it runs on. */
export function productsOf(testCase: EvalCase): readonly string[] {
  const lines = (order: readonly Readonly<{ product: string }>[] | undefined) => order?.map(({ product }) => product) ?? [];
  const shown = (photo: MessageInput["photo"]) => photo && "shows" in photo && photo.shows !== "not_product" && photo.shows !== "not_found" ? [photo.shows] : [];
  const start = startOf(testCase);
  const stated = (expectation: Readonly<{ stages?: StageExpectation }>) => expectation.stages?.product ? [expectation.stages.product] : [];
  const seeded = [...lines(start.earlierOrder), ...lines(start.order), ...start.pendings.flatMap(pendingProducts)];
  if (testCase.pass === "image") return testCase.expected.flatMap((expectation) => expectation.kind === "found" ? [expectation.product] : []);
  if (testCase.pass === "conversation") {
    return [...seeded, ...testCase.steps.flatMap((step) => isEventStep(step) ? (step.event === "deactivate_product" ? [step.product] : [])
      : [...shown(step.input.photo), ...expectationsOfStep(step).flatMap((expectation) => [...lines(expectation.order), ...stated(expectation)])])];
  }
  return [...seeded, ...lines(testCase.input.order), ...shown(testCase.input.photo), ...testCase.expected.flatMap((expectation) => [...lines(expectation.order), ...stated(expectation)])];
}

/**
 * Checks the seeded start against the catalog (products are checked apart): an order line's variant is exactly one variant of its
 * product, a product pending's `known` is part of a variant that still lacks some attribute, a doubtful pending's candidates differ and
 * each `known` pair exists on every one of them (production keeps only what all candidates offer).
 */
function assertKnownStart(loaded: EvalCatalog, testCase: EvalCase): void {
  const { order, earlierOrder, pendings } = startOf(testCase);
  for (const { product, variant } of [...(earlierOrder ?? []), ...order]) {
    if (!variantOfCatalog(loaded, product, variant)) throw new Error(`Seeded order line of ${product} matches no catalog variant`);
  }
  for (const pending of pendings) {
    if ("product" in pending) {
      if (!isPartOfAVariant(loaded, pending.product, pending.known, true)) throw new Error(`Pending of ${pending.product} has known values that are not part of one incomplete variant`);
      continue;
    }
    if (new Set(pending.candidates).size !== pending.candidates.length) throw new Error("A doubtful pending names the same candidate twice");
    for (const [name, value] of Object.entries(pending.known)) {
      if (!pending.candidates.every((candidate) => isPartOfAVariant(loaded, candidate, { [name]: value }, false))) throw new Error("A doubtful pending has known values a candidate lacks");
    }
  }
}

/** Validates a case table against a catalog; duplicated ids and products outside the catalog fail like a schema error. */
export function parseCases(input: readonly EvalCaseInput[], catalog: EvalCatalog = committedCatalog): readonly EvalCase[] {
  const cases = z.array(evalCase).parse(input);
  const seen = new Set<string>();
  for (const { id } of cases) {
    if (seen.has(id)) throw new Error(`Duplicated eval case id ${id}`);
    seen.add(id);
  }
  for (const testCase of cases) {
    const loaded = testCase.catalog === "variants" ? variantsCatalog : catalog;
    assertKnownProducts(loaded, productsOf(testCase));
    assertKnownStart(loaded, testCase);
  }
  return cases;
}

/** A message case with a photo, or a conversation with a photo in any step: the cases the report counts apart (`CaseRecord.photoCase`). */
export function isPhotoCase(testCase: EvalCase): boolean {
  if (testCase.pass === "image") return true;
  if (testCase.pass === "conversation") return testCase.steps.some((step) => isMessageStep(step) && step.input.photo !== undefined);
  return testCase.input.photo !== undefined;
}

/**
 * Cases whose docs allow several answers, or marked ambiguous, are also graded by the judge model. The indistinguishable pair has a
 * founder rule instead (cases/identification.ts), so no judge. Conversations are scored by their expectations alone.
 */
export const needsJudge = (testCase: EvalCase) => testCase.pass !== "conversation" && (testCase.ambiguous !== undefined
  || (testCase.expected.length > 1 && !testCase.tags.includes("indistinguishable-pair")));
