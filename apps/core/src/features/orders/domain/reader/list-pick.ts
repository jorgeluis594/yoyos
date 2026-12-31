import { messageWords } from "@core/src/shared/domain/message-words";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ExtractedRequest, IntentReading, PendingRef, ProductMention, ProductResolution, ReadingInput, RequestRef } from "@core/src/features/orders/domain/reader/readings";
import type { VerifiedRequest } from "@core/src/features/orders/domain/reader/quotes";
import type { ProductId } from "@core/src/features/products/domain/product";

/** The numbered list Yoyos last sent, for the pending it asked about. */
export type SentList = Readonly<{ pendingId: ChatPendingId; products: readonly Readonly<{ productId: ProductId; name: string }>[] }>;
/** A request that chooses a line of that list. */
export type ListPick = Readonly<{ request: RequestRef; ref: PendingRef; productId: ProductId; position: number; words: string; picking: string; message: string }>;

const folded = (text: string) => messageWords(text).join(" ");
const namesListed = (words: string, list: SentList): boolean => {
  const said = ` ${folded(words)} `;
  return list.products.some(({ name }) => folded(name) !== "" && said.includes(` ${folded(name)} `));
};

const phrase = (text: string): string => ` ${folded(text)} `;
/** Whole words only. */
const hasWords = (text: string, words: string): boolean => folded(words) !== "" && phrase(text).includes(phrase(words));

/** Null when there is no pick, or it is dropped: out of the list, its pending gone, words that pick it not in the message, or a listed product named. */
export function listPickOf(intent: IntentReading, input: ReadingInput, list: SentList | null): ListPick | null {
  const choice = intent.reply?.listChoice;
  if (!list || !choice || intent.kind !== "requests") return null;
  const request = intent.requests[choice.request - 1];
  const product = list.products[choice.position - 1];
  const pending = input.pendings.find(({ pendingId }) => pendingId === list.pendingId);
  if (!request || !product || !pending || !hasWords(input.current.text, choice.words) || namesListed(request.quote.text, list)) return null;
  return { request: request.id, ref: pending.ref, productId: product.productId, position: choice.position, words: request.quote.text, picking: choice.words, message: input.current.text };
}

type Span = Readonly<{ from: number; to: number }>;
/** Where the words of `part` appear, whole, in these words. */
function spansOf(words: readonly string[], part: string): readonly Span[] {
  const wanted = messageWords(part);
  return words.flatMap((_, from) => (wanted.length && wanted.every((word, index) => words[from + index] === word) ? [{ from, to: from + wanted.length }] : []));
}
const overlap = (one: Span, other: Span) => one.from < other.to && other.from < one.to;
const inside = (one: Span, other: Span) => one.from >= other.from && one.to <= other.to;

/**
 * The number that picks the line is not a quantity of units: when its words touch the ones that pick, it is one only if the same request also
 * says them apart from that pick. Positions are those of the message, so it does not matter where the model cut the quotes.
 */
function quantityWithoutPick(request: ExtractedRequest, pick: ListPick): ExtractedRequest["quantity"] {
  const { quantity } = request;
  if (quantity?.value !== pick.position) return quantity;
  const words = messageWords(pick.message);
  const picks = spansOf(words, pick.picking);
  // Each place of the request with the pick inside it: the same words may be said elsewhere about something else.
  const paired = spansOf(words, pick.words).flatMap((of) => picks.filter((picked) => overlap(picked, of)).map((picked) => ({ of, picked })));
  // A request cut inside a word is not found, or may not reach the pick: the whole message stands for it.
  const pairs = paired.length ? paired : picks.map((picked) => ({ of: { from: 0, to: words.length }, picked }));
  const said = spansOf(words, quantity.quote.text);
  if (!pairs.some(({ picked }) => said.some((span) => overlap(span, picked)))) return quantity;
  return pairs.some(({ of, picked }) => said.some((span) => inside(span, of) && !overlap(span, picked))) ? quantity : null;
}

/** The picked request aims at the list's pending, named by the buyer's words. */
export const retargetPick = (requests: readonly VerifiedRequest[], pick: ListPick | null): readonly VerifiedRequest[] => (pick
  ? requests.map((verified) => (verified.request.request !== pick.request ? verified : { ...verified, request: { ...verified.request,
    target: { kind: "pending", ref: pick.ref, named: { source: "current", text: pick.words } }, quantity: quantityWithoutPick(verified.request, pick) } }))
  : requests);

/** The mentions with the picked one fixed to its single product; a pick with no value needs no resolution call. */
export function pickedMentions(mentions: readonly ProductMention[], requests: readonly VerifiedRequest[], pick: ListPick | null): readonly ProductMention[] {
  const picked = pick && requests.find(({ request }) => request.request === pick.request);
  if (!pick || !picked) return mentions;
  const others = mentions.filter(({ request }) => request !== pick.request);
  const { values } = picked.request;
  return values.length ? [...others, { request: pick.request, words: { source: "current", text: pick.words }, values, candidateIds: [pick.productId], fixed: true }] : others;
}

/** The picked request is resolved to its product, keeping the values the resolution mapped on it. */
export function pickedResolutions(resolutions: readonly ProductResolution[], requests: readonly VerifiedRequest[], pick: ListPick | null): readonly ProductResolution[] {
  if (!pick || !requests.some(({ request }) => request.request === pick.request)) return resolutions;
  const answered = resolutions.find(({ request }) => request === pick.request);
  const mapped = answered?.kind === "chosen" && answered.productId === pick.productId ? answered : null;
  return [...resolutions.filter(({ request }) => request !== pick.request),
    { request: pick.request, kind: "chosen", productId: pick.productId, values: mapped?.values ?? [], ...(mapped?.unmatched ? { unmatched: mapped.unmatched } : {}) }];
}
