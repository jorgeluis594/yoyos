import { z } from "zod";
import { takenFieldNames, takenFieldsOf, takenWordsOf, type TakenField } from "@core/src/features/orders/domain/taken-words";
import type { ProductId } from "@core/src/features/products/domain/product";
import { receptionReadings, type Reception } from "@core/src/features/orders/domain/reception";
import type {
  AddressSpan, ContextMessageRef, ExtractedRequest, HandoverReading, IntentReading, ItemRef, NoIntentReason, PendingRef, ProductRef, ProductResolution, Quote, ResolvedValue, RequestIntent, RequestKind, RequestRef,
} from "@core/src/features/orders/domain/reader/readings";
import { invoiceRequestReadings, type InvoiceRequestReading } from "@core/src/features/orders/domain/reader/readings";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";

export const addressPlaceholder = "[dirección]";
/** Stands for any word a model returned as data of an order taking. */
export const dataPlaceholder = "[dato]";
const minPhoneDigits = 7;
const keptLeadingDigits = 3;
const keptTrailingDigits = 2;
const maskDigit = "•";

/** A run of at least 7 digits that may be split by spaces, dots, dashes or parentheses, with an optional leading `+`. */
const digitRun = /\+?\d(?:[ .\-()]*\d){6,}/g;

function maskDigitRun(run: string): string {
  const total = [...run].filter((char) => char >= "0" && char <= "9").length;
  let seen = 0;
  return [...run].map((char) => {
    if (char < "0" || char > "9") return char;
    const index = seen;
    seen += 1;
    return index >= keptLeadingDigits && index < total - keptTrailingDigits ? maskDigit : char;
  }).join("");
}

/** The stage inputs render line breaks as «⏎», so a reported span may hold one where the message has the real break. */
const lineBreak = "(?:\\r\\n|[\\n\\r\\u0085\\u2028\\u2029])";
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const spanPattern = (span: string): RegExp => new RegExp(span.split("⏎").map(escaped).join(lineBreak), "g");

const accented: Readonly<Record<string, string>> = { a: "aáàâãä", e: "eéèêë", i: "iíìîï", o: "oóòôõö", u: "uúùûü", n: "nñ", c: "cç" };
const letterPattern = (char: string) => {
  const variants = accented[char.normalize("NFD")[0]!.toLowerCase()];
  return variants ? `[${variants}]` : escaped(char);
};
const wordEdge = "[\\p{L}\\p{N}]";

/** A data word as a model copied it: whatever the case, accents or spacing of the text, and never inside another word. */
function wordPattern(word: string): RegExp {
  const body = word.replace(/⏎/g, " ").trim().split(/\s+/).map((part) => [...part].map(letterPattern).join("")).join("[\\s⏎]+");
  const before = new RegExp(`^${wordEdge}`, "u").test(word.trim()) ? `(?<!${wordEdge})` : "";
  const after = new RegExp(`${wordEdge}$`, "u").test(word.trim()) ? `(?!${wordEdge})` : "";
  return new RegExp(`${before}${body}${after}`, "giu");
}

/**
 * Addresses and data words first (the longest span wins when two overlap), then phone-like digit runs.
 * A span that is not a substring of the text is ignored. A text masked once is never masked again by the callers.
 */
export function maskPersonalData(text: string, addressSpans: readonly string[], dataWords: readonly string[] = []): string {
  const spans = [
    ...[...new Set(addressSpans)].filter((span) => span.length > 0).map((span) => ({ length: span.length, pattern: spanPattern(span), placeholder: addressPlaceholder })),
    ...[...new Set(dataWords)].filter((word) => word.trim().length > 0).map((word) => ({ length: word.trim().length, pattern: wordPattern(word), placeholder: dataPlaceholder })),
  ].sort((a, b) => b.length - a.length);
  const withoutSpans = spans.reduce((masked, { pattern, placeholder }) => masked.replace(pattern, placeholder), text);
  return withoutSpans.replace(digitRun, (run) => run.replace(/\d/g, "0").length >= minPhoneDigits ? maskDigitRun(run) : run);
}

/** What a reading during an order taking hides from its trace. */
export type TakingMask = Readonly<{
  words: readonly string[];
  /** The data block was invalid: the words are unknown, so no text of the message is stored. */
  withheld: boolean;
  /** Context messages whose stored mask already hides data, or whose data is unknown: no quote of theirs is stored. */
  hiddenRefs: ReadonlySet<ContextMessageRef>;
}>;
export const noTakingMask: TakingMask = { words: [], withheld: false, hiddenRefs: new Set() };

export function takingMaskOf(reading: IntentReading | null,
  context: Readonly<{ contextMessageIds: ReadonlyMap<ContextMessageRef, string>; masks: ReadonlyMap<string, string>; unread?: ReadonlySet<string> }> | null): TakingMask {
  const hiddenRefs = new Set([...context?.contextMessageIds ?? []].filter(([, id]) => context!.masks.get(id)?.includes(dataPlaceholder) || context!.unread?.has(id)).map(([ref]) => ref));
  const taking = reading?.taking;
  if (taking === "unavailable") return { words: [], withheld: true, hiddenRefs };
  return { words: taking ? takenWordsOf(taking) : [], withheld: false, hiddenRefs };
}

type Hidden = TakingMask & Readonly<{ addresses: readonly AddressSpan[] }>;

type StoredQuote = Quote;
type StoredRequestIntent = Readonly<{ id: RequestRef; kind: RequestKind; quote: StoredQuote }>;
type AddressCount = Readonly<{ message: "current" | ContextMessageRef; count: number }>;
type StoredTaken = Readonly<{ takenFields?: readonly TakenField[] }>;

/** What the trace keeps of a stage answer. The intent addresses are only counted: no span text is stored. */
export type StoredStageOutput =
  | Readonly<{ stage: "intent"; possiblePurchase?: boolean; reception?: Reception; invoiceRequested?: InvoiceRequestReading; kind: "requests"; requests: readonly StoredRequestIntent[]; language: BuyerLanguage; addressSpans: readonly AddressCount[] }> & StoredTaken
  | Readonly<{ stage: "intent"; possiblePurchase?: boolean; reception?: Reception; invoiceRequested?: InvoiceRequestReading; kind: "no_intent"; reason: NoIntentReason; language: BuyerLanguage; addressSpans: readonly AddressCount[] }> & StoredTaken
  | Readonly<{ stage: "intent"; possiblePurchase?: boolean; reception?: Reception; invoiceRequested?: InvoiceRequestReading; kind: "not_sales" | "unsure"; language: BuyerLanguage; addressSpans: readonly AddressCount[] }> & StoredTaken
  | Readonly<{ stage: "handover"; handsOver: HandoverReading["handsOver"]; takenFields: readonly TakenField[] }>
  | Readonly<{ stage: "extraction"; requests: readonly ExtractedRequest[] }>
  | Readonly<{ stage: "resolution"; resolutions: readonly ProductResolution[] }>
  | Readonly<{ stage: "reception"; reception: Reception }>;

const messageKey = (message: "current" | ContextMessageRef): string => message;
const spansOf = (spans: readonly AddressSpan[], message: "current" | ContextMessageRef) => spans.filter((span) => messageKey(span.message) === messageKey(message)).map((span) => span.text);
const quoteMessage = (quote: Quote): "current" | ContextMessageRef => quote.source === "current" ? "current" : quote.ref;

function maskQuote(quote: Quote, hidden: Hidden): Quote {
  const emptied = hidden.withheld || (quote.source === "context" && hidden.hiddenRefs.has(quote.ref));
  const text = emptied ? "" : maskPersonalData(quote.text, spansOf(hidden.addresses, quoteMessage(quote)), hidden.words);
  return quote.source === "current" ? { source: "current", text } : { source: "context", ref: quote.ref, text };
}
const maskOptional = (quote: Quote | null, hidden: Hidden) => quote === null ? null : maskQuote(quote, hidden);

function countByMessage(addresses: readonly AddressSpan[]): readonly AddressCount[] {
  const counts = new Map<string, AddressCount>();
  for (const span of addresses) counts.set(messageKey(span.message), { message: span.message, count: (counts.get(messageKey(span.message))?.count ?? 0) + 1 });
  return [...counts.values()];
}

function maskTarget(target: ExtractedRequest["target"], hidden: Hidden): ExtractedRequest["target"] {
  switch (target.kind) {
    case "named": return { kind: "named", words: maskQuote(target.words, hidden) };
    case "item": return { kind: "item", ref: target.ref, named: maskOptional(target.named, hidden) };
    case "pending": return { kind: "pending", ref: target.ref, named: maskOptional(target.named, hidden) };
    default: return target;
  }
}

function maskExtracted(request: ExtractedRequest, hidden: Hidden): ExtractedRequest {
  return { ...request, target: maskTarget(request.target, hidden),
    values: request.values.map((value) => ({ attributeWords: maskOptional(value.attributeWords, hidden), valueWords: maskQuote(value.valueWords, hidden) })),
    quantity: request.quantity && { ...request.quantity, quote: maskQuote(request.quantity.quote, hidden) },
    price: request.price && { ...request.price, quote: maskQuote(request.price.quote, hidden) },
    changeVerb: maskOptional(request.changeVerb, hidden) };
}

function maskResolution(resolution: ProductResolution, hidden: Hidden): ProductResolution {
  if (resolution.kind === "none") return resolution;
  const maskValues = (values: readonly ResolvedValue[]) => values.map((value) => ({ attribute: value.attribute, value: value.value, quote: maskQuote(value.quote, hidden) }));
  if (resolution.kind === "between") return resolution.values ? { ...resolution, values: maskValues(resolution.values) } : resolution;
  const unmatched = resolution.unmatched ? { unmatched: resolution.unmatched.map((quote) => (quote.attribute === undefined ? maskQuote(quote, hidden) : { ...maskQuote(quote, hidden), attribute: quote.attribute })) } : {};
  return { ...resolution, values: maskValues(resolution.values), ...unmatched };
}

function maskIntent(reading: IntentReading, hidden: Hidden): StoredStageOutput {
  const addressSpans = countByMessage(reading.addresses);
  const purchase = { ...(reading.possiblePurchase ? { possiblePurchase: true } : {}), ...(reading.reception ? { reception: reading.reception } : {}),
    ...(reading.invoiceRequested ? { invoiceRequested: reading.invoiceRequested } : {}),
    ...(reading.taking && reading.taking !== "unavailable" ? { takenFields: takenFieldsOf(reading.taking) } : {}) };
  switch (reading.kind) {
    case "requests": return { stage: "intent", kind: "requests", language: reading.language, addressSpans, ...purchase,
      requests: reading.requests.map((request: RequestIntent) => ({ id: request.id, kind: request.kind, quote: maskQuote(request.quote, hidden) })) };
    case "no_intent": return { stage: "intent", kind: "no_intent", reason: reading.reason, language: reading.language, addressSpans, ...purchase };
    case "not_sales":
    case "unsure": return { stage: "intent", kind: reading.kind, language: reading.language, addressSpans, ...purchase };
  }
}

/**
 * The whole stage answer in its stored form: every string passes through `maskPersonalData` with the address spans the intent stage reported
 * for that message and the data words of a taking, and the intent's own `addresses` become a count per message.
 */
export function maskStageOutput(stage: "intent", output: IntentReading, addresses: readonly AddressSpan[], taking?: TakingMask): StoredStageOutput;
export function maskStageOutput(stage: "extraction", output: readonly ExtractedRequest[], addresses: readonly AddressSpan[], taking?: TakingMask): StoredStageOutput;
export function maskStageOutput(stage: "resolution", output: readonly ProductResolution[], addresses: readonly AddressSpan[], taking?: TakingMask): StoredStageOutput;
export function maskStageOutput(stage: "reception", output: Reception, addresses: readonly AddressSpan[], taking?: TakingMask): StoredStageOutput;
export function maskStageOutput(stage: "intent" | "extraction" | "resolution" | "reception", output: IntentReading | Reception | readonly ExtractedRequest[] | readonly ProductResolution[],
  addresses: readonly AddressSpan[], taking: TakingMask = noTakingMask): StoredStageOutput {
  const hidden: Hidden = { ...taking, addresses };
  if (stage === "reception") return { stage, reception: output as Reception };
  if (stage === "intent") return maskIntent(output as IntentReading, hidden);
  if (stage === "extraction") return { stage, requests: (output as readonly ExtractedRequest[]).map((request) => maskExtracted(request, hidden)) };
  return { stage, resolutions: (output as readonly ProductResolution[]).map((resolution) => maskResolution(resolution, hidden)) };
}

/** The handover keeps whether it was passed and which data it found, never a word. */
export const storedHandover = ({ handsOver, words }: HandoverReading): StoredStageOutput =>
  ({ stage: "handover", handsOver, takenFields: words === "unavailable" ? [] : takenFieldsOf(words) });

const ref = <T extends string>() => z.string().min(1).max(20).transform((value) => value as T);
const messageRef = z.union([z.literal("current"), ref<ContextMessageRef>()]);
const storedQuote: z.ZodType<Quote> = z.union([
  z.strictObject({ source: z.literal("current"), text: z.string() }),
  z.strictObject({ source: z.literal("context"), ref: ref<ContextMessageRef>(), text: z.string() }),
]);
/** An unmatched value also keeps the option the resolution said it is of, when the version says. */
const storedUnmatched = z.union([
  z.strictObject({ source: z.literal("current"), text: z.string(), attribute: z.string().nullable().optional() }),
  z.strictObject({ source: z.literal("context"), ref: ref<ContextMessageRef>(), text: z.string(), attribute: z.string().nullable().optional() }),
]);
const requestKind = z.enum(["add", "remove", "change_quantity", "change_variant", "complete_pending", "decline", "mention_price", "ready", "payment_request", "not_allowed"]);
const language = z.enum(["es", "pt"]);
const addressSpans = z.array(z.strictObject({ message: messageRef, count: z.number().int().min(1) })) as unknown as z.ZodType<readonly AddressCount[]>;
const productId = z.string().min(1).transform((value) => value as ProductId);

const extractedRequest: z.ZodType<ExtractedRequest> = z.strictObject({
  request: ref<RequestRef>(), kind: requestKind,
  target: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("named"), words: storedQuote }),
    z.strictObject({ kind: z.literal("item"), ref: ref<ItemRef>(), named: storedQuote.nullable() }),
    z.strictObject({ kind: z.literal("pending"), ref: ref<PendingRef>(), named: storedQuote.nullable() }),
    z.strictObject({ kind: z.literal("photo_same_message") }),
    z.strictObject({ kind: z.literal("photo_just_sent") }),
    z.strictObject({ kind: z.literal("product"), ref: ref<ProductRef>() }),
    z.strictObject({ kind: z.literal("context"), basis: z.enum(["last_photo", "mentioned_product", "only_item"]), ref: z.string().min(1).max(20).transform((value) => value as ContextMessageRef | ItemRef) }),
    z.strictObject({ kind: z.literal("none") }),
  ]),
  values: z.array(z.strictObject({ attributeWords: storedQuote.nullable(), valueWords: storedQuote })),
  quantity: z.strictObject({ value: z.number(), mode: z.enum(["add", "set", "decrease"]), quote: storedQuote }).nullable(),
  price: z.strictObject({ amount: z.number(), currency: z.enum(["order", "other"]), basis: z.enum(["unit", "lot", "not_explicit"]), quote: storedQuote }).nullable(),
  changeVerb: storedQuote.nullable(),
  /** Traces stored before the tags existed have none. */
  tags: z.array(z.string().min(1)).default([]),
}) as unknown as z.ZodType<ExtractedRequest>;

const resolvedValue = z.strictObject({ attribute: z.string(), value: z.string(), quote: storedQuote });
const productResolution: z.ZodType<ProductResolution> = z.discriminatedUnion("kind", [
  z.strictObject({ request: ref<RequestRef>(), kind: z.literal("chosen"), productId,
    values: z.array(resolvedValue), unmatched: z.array(storedUnmatched).optional(), namesProduct: z.literal(false).optional() }),
  z.strictObject({ request: ref<RequestRef>(), kind: z.literal("between"), productIds: z.array(productId).min(2).max(4), values: z.array(resolvedValue).optional(), namesProduct: z.literal(false).optional() }),
  z.strictObject({ request: ref<RequestRef>(), kind: z.literal("none") }),
]) as unknown as z.ZodType<ProductResolution>;

const possiblePurchase = z.boolean().optional();
const takenFields = z.array(z.enum(takenFieldNames));
const reception = z.enum(receptionReadings);
const invoiceRequested = z.enum(invoiceRequestReadings).optional();
const intentRequest = z.strictObject({ id: ref<RequestRef>(), kind: requestKind, quote: storedQuote });

export const storedStageOutputSchema: z.ZodType<StoredStageOutput> = z.union([
  z.strictObject({ stage: z.literal("intent"), kind: z.literal("requests"), requests: z.array(intentRequest), language, addressSpans, possiblePurchase, reception: reception.optional(), invoiceRequested, takenFields: takenFields.optional() }),
  z.strictObject({ stage: z.literal("intent"), kind: z.literal("no_intent"), reason: z.enum(["greeting", "thanks", "question", "payment_report", "other"]), language, addressSpans, possiblePurchase, reception: reception.optional(), invoiceRequested, takenFields: takenFields.optional() }),
  z.strictObject({ stage: z.literal("intent"), kind: z.enum(["not_sales", "unsure"]), language, addressSpans, possiblePurchase, reception: reception.optional(), invoiceRequested, takenFields: takenFields.optional() }),
  z.strictObject({ stage: z.literal("handover"), handsOver: z.enum(["yes", "no", "unsure"]), takenFields }),
  z.strictObject({ stage: z.literal("extraction"), requests: z.array(extractedRequest) }),
  z.strictObject({ stage: z.literal("reception"), reception }),
  z.strictObject({ stage: z.literal("resolution"), resolutions: z.array(productResolution) }),
]) as unknown as z.ZodType<StoredStageOutput>;
