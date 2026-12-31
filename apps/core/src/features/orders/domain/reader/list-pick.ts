import { messageWords } from "@core/src/shared/domain/message-words";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ExtractedRequest, IntentReading, PendingRef, ProductMention, ProductResolution, ReadingInput, RequestRef } from "@core/src/features/orders/domain/reader/readings";
import type { VerifiedRequest } from "@core/src/features/orders/domain/reader/quotes";
import type { ProductId } from "@core/src/features/products/domain/product";

/** The numbered list Yoyos last sent, for the pending it asked about. */
export type SentList = Readonly<{ pendingId: ChatPendingId; products: readonly Readonly<{ productId: ProductId; name: string }>[] }>;
/** A request that chooses a line of that list. */
export type ListPick = Readonly<{ request: RequestRef; ref: PendingRef; productId: ProductId; position: number; words: string; picking: string }>;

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
  return { request: request.id, ref: pending.ref, productId: product.productId, position: choice.position, words: request.quote.text, picking: choice.words };
}

/** The number that picks the line is not a quantity of units: it is one only while it is not also said outside the words that pick. */
function quantityWithoutPick(request: ExtractedRequest, pick: ListPick): ExtractedRequest["quantity"] {
  const { quantity } = request;
  if (quantity?.value !== pick.position || !hasWords(pick.picking, quantity.quote.text)) return quantity;
  const rest = phrase(pick.words).replace(phrase(pick.picking), " | ");
  return rest.includes(phrase(quantity.quote.text)) ? quantity : null;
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
