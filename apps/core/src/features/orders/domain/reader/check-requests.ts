import type { Money } from "@shared/money";
import type { ChatMessageOutcome, ProductIdentification } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ChangeVariantResolution, ItemTarget, ReportOutcome, ResolvedChatAction } from "@core/src/features/orders/domain/chat-order";
import { maxPendingCandidates, type StoredChatPending, type PhotoLeft, type ChatPendingId } from "@core/src/features/orders/domain/chat-pendings";
import { mentionedPriceOf, type StatedPrice } from "@core/src/features/orders/domain/mentioned-price";
import type { PositiveInteger } from "@core/src/features/orders/domain/order";
import { conflictsWithKnown, describePendings, normalizeValue, pendingPriceOf, resolveVariant, type AdvanceRequest, type AttributeChoice, photoOfRefused } from "@core/src/features/orders/domain/pending-transitions";
import { choicesFromWords, openAttributes, questionValues } from "@core/src/features/orders/domain/reader/check-questions";
import { notAvailableReason, refusesRaise } from "@core/src/features/orders/domain/product-availability";
import type { CheckedAction } from "@core/src/features/orders/domain/reader/decide";
import { nameHolds, soldAsWritten } from "@core/src/features/orders/domain/reader/choose-photo-product";
import { lackedValues, readPhotoRequests, resolveReferences, type CheckPhoto, type PhotoDirective, type PhotoReading } from "@core/src/features/orders/domain/reader/photo-requests";
import type { CertaintySignals, DoubtReason, ProblemKind } from "@core/src/features/orders/domain/reader/decision";
import type { VerifiedRequest } from "@core/src/features/orders/domain/reader/quotes";
import type { BuyerLanguage, ContextMessageRef, ExtractedRequest, ItemRef, PendingRef, ProductResolution, ProductRef, RequestRef } from "@core/src/features/orders/domain/reader/readings";
import type { SuggestedQuestion } from "@core/src/features/orders/domain/suggested-question";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { MatchConfidence } from "@core/src/features/products/domain/image-identification";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";

export type { CheckedAction };

/** A product of the catalog search; `shown` marks the one a photo of this message showed. */
export type CheckProduct = ProductForReading & Readonly<{ shown: boolean; shownVariantId: VariantId | null; identification: ProductIdentification | null }>;
export type CheckItem = Readonly<{ ref: ItemRef; variantId: VariantId; productId: ProductId | null; productName: string; variantAttributes: Readonly<Record<string, string>>;
  quantity: number; unitPrice: Money }>;
/** What the last photo in the context was about, for the photo-then-variant guard. */
export type LastPhoto = Readonly<{ kind: "none" | "not_identified" }> | Readonly<{ kind: "product"; productId: ProductId; added: boolean }>;
/** The locked state the checks read. Nothing in it came from a model. */
export type CheckSnapshot = Readonly<{
  messageKind: "text" | "photo_product" | "photo_not_product";
  language: BuyerLanguage;
  products: readonly CheckProduct[];
  items: readonly CheckItem[];
  pendings: readonly Readonly<{ ref: PendingRef; pending: StoredChatPending }>[];
  /** The refs of pendings that ended before this message; a request on one is urgent, never applied. */
  endedPendings?: readonly PendingRef[];
  order: "open" | "closed" | "none";
  /** The open order only takes additions. */
  additionsOnly: boolean;
  photoJustSent: PhotoLeft | null;
  lastPhoto: LastPhoto;
  /** What the search of this message's photo answered; absent for a text. */
  photo?: CheckPhoto;
  /** The previous incoming message was a photo. */
  previousWasPhoto?: boolean;
  /** The products each context message mentioned. */
  contextProducts: ReadonlyMap<ContextMessageRef, readonly ProductId[]>;
}>;

type Urgent = NonNullable<CheckedAction["urgent"]>;
type Said = Readonly<{ request: ExtractedRequest; complete: boolean }>;
type Env = Readonly<{ snapshot: CheckSnapshot; resolutions: readonly ProductResolution[]; claims: ReadonlyMap<string, number>; added: ReadonlySet<ProductId>;
  /** Completions that took a quantity change of the same message, and adds a photo caption made of words with no product: their target is only as named as that was. */ contextual?: ReadonlySet<RequestRef>;
  /** Requests the code aimed at the photo just sent (the model did not say so): their target is only as named as the model's own was, which is context. */ retargeted?: ReadonlySet<RequestRef>; /** See `resolveReferences`. */ unproven?: ReadonlySet<RequestRef> }>;
type Named = CertaintySignals["targetNamed"];

const changeKinds: ReadonlySet<ExtractedRequest["kind"]> = new Set(["add", "remove", "change_quantity", "change_variant", "complete_pending", "mention_price"]);
const itemKinds: ReadonlySet<ExtractedRequest["kind"]> = new Set(["remove", "change_quantity", "change_variant", "mention_price"]);
/** The kinds of request that say something about the product of the photo in the same message: the others (payment, ready, not allowed) leave the photo itself to be added. */
const coversShownProduct: ReadonlySet<ExtractedRequest["kind"]> = new Set(["add", "remove", "change_quantity", "change_variant", "complete_pending", "decline", "mention_price"]);
const maxQuestionProducts = 10;

const report = (outcome: ReportOutcome): ResolvedChatAction => ({ kind: "report", outcome });
/** A request for a product core does not recognize keeps the quantity it stated for the product it leaves to resolve. */
const unrecognized = (source: "photo" | "text", quantity: number): ResolvedChatAction => ({ kind: "report", outcome: { kind: "not_identified", source, identification: null, silent: false }, ...(quantity === 1 ? {} : { quantity }) });
const invalid = (reason: Extract<ChatMessageOutcome, { kind: "invalid_action" }>["reason"]): ResolvedChatAction => report({ kind: "invalid_action", orderId: null, reason });
const textIdentification = (productId: ProductId): ProductIdentification => ({ method: "text", productId, confidence: null });
const identificationOf = (product: CheckProduct): ProductIdentification => product.identification ?? textIdentification(product.productId);
const signalsOf = (said: Said, targetNamed: Named, over: Partial<CertaintySignals> = {}): CertaintySignals =>
  ({ quotesComplete: said.complete, targetNamed, variantChangeVerb: "not_applicable", candidates: "single", ...over });
const checked = (said: Said, action: ResolvedChatAction, signals: CertaintySignals, over: Partial<Pick<CheckedAction, "doubt" | "urgent" | "blocked" | "risk" | "asks">> = {}): CheckedAction =>
  ({ request: said.request.request, action, signals, doubt: null, urgent: null, blocked: null, ...over });
const problem = (said: Said, outcome: ReportOutcome, problemKind: ProblemKind | null, question: SuggestedQuestion | null, named: Named = "context"): CheckedAction =>
  checked(said, report(outcome), signalsOf(said, named), { urgent: { problem: problemKind ?? "reader_doubt", question } });
const names = (items: readonly Readonly<{ productName: string }>[]): readonly string[] => [...new Set(items.map((item) => item.productName))].slice(0, maxQuestionProducts);
const orNull = <T,>(list: readonly T[], build: (list: readonly T[]) => SuggestedQuestion): SuggestedQuestion | null => (list.length > 0 ? build(list) : null);
const statedOf = (price: NonNullable<ExtractedRequest["price"]>): StatedPrice => ({ amount: String(price.amount), currency: price.currency === "order" ? "not_named" : "other", per: price.basis });
const whole = (value: number | undefined, minimum: number): boolean => value === undefined || (Number.isInteger(value) && value >= minimum);

/**
 * Turns the verified readings and product resolutions into resolved actions with their certainty signals, against the locked state.
 * Pure: no value of a model reaches the order except through a catalog variant, and every failed check is a report that leaves the rest applied.
 */
export function checkRequests(read: readonly VerifiedRequest[], stageResolutions: readonly ProductResolution[], snapshot: CheckSnapshot): readonly CheckedAction[] {
  const { requests, resolutions, unproven } = referencesOf(read, stageResolutions, snapshot);
  if (snapshot.messageKind === "photo_not_product") {
    const first = requests.find((entry) => changeKinds.has(entry.request.kind));
    return first ? [checked(first, report({ kind: "image_with_request" }), signalsOf(first, "context"), { urgent: { problem: "image_with_request", question: null } })] : [];
  }
  const claims = new Map<string, number>();
  const retargeted = requests.map((verified) => justSentRetargeted(photoRetargeted(shownIfUnresolved(namedOnlyIfResolved(verified, resolutions, snapshot), resolutions, snapshot), snapshot), verified, snapshot));
  for (const entry of retargeted) {
    const id = claimedPending(entry.request, snapshot);
    if (id) claims.set(id, (claims.get(id) ?? 0) + 1);
  }
  const referenced = new Map(read.flatMap(({ request: { request, target } }): [RequestRef, ProductRef][] => (target.kind === "product" ? [[request, target.ref]] : [])));
  const { requests: folded, absorbedBy, contextual: completing } = foldSameMessage(retargeted, resolutions, snapshot, referenced);
  const doubtful = new Set(requests.filter((entry, index) => retargeted[index]?.request.target.kind === "photo_same_message" && entry.request.target.kind === "named").map((entry) => entry.request.request));
  const contextual = new Set([...completing, ...doubtful]);
  const aimedByCode = new Set(retargeted.flatMap((entry, index) => entry.request.target.kind === "photo_just_sent" && requests[index]?.request.target.kind !== "photo_just_sent" ? [entry.request.request] : []));
  const env: Env = { snapshot, resolutions, claims, added: new Set(retargeted.flatMap((entry) => addedProductsOf(entry, resolutions, snapshot))), contextual, retargeted: aimedByCode, unproven };
  const reading = photoReadingOf(folded, resolutions, snapshot);
  const later = laterMessage(reading?.requests ?? folded, read, env);
  const actions = later.requests.flatMap((entry) => {
    const directive = reading?.directives.get(entry.request.request);
    const checked = directive ? checkDirected(directive, env) : checkOne(entry, env);
    return checked.map((action) => withAbsorbed(directive?.made ? { ...action, photoChoice: directive.made } : action, absorbedBy.get(action.request)));
  });
  actions.push(...later.actions);
  // A value no request could take is reported once, unless the message already reports a problem.
  return reading?.doubt && !actions.some(({ urgent }) => urgent !== null) ? [...actions, lostValue()] : actions;
}

/** Whether the buyer named a product in words. */
const namesWords = (target: ExtractedRequest["target"]): boolean => target.kind === "named" || ((target.kind === "item" || target.kind === "pending") && target.named !== null);

/** Whether the words of the request are the name of a product, which ends what had been refused. */
const namesProductIn = (request: ExtractedRequest, env: Env): boolean => {
  const resolution = resolutionOf(request, env);
  return namesWords(request.target) && resolution?.kind === "chosen" && resolution.namesProduct !== false;
};

/** The kinds that would change a line or a pending on what a photo was about. */
const afterPhotoKinds: ReadonlySet<ExtractedRequest["kind"]> = new Set(["add", "change_variant", "complete_pending", "change_quantity"]);

type Later = Readonly<{ requests: readonly VerifiedRequest[]; actions: readonly CheckedAction[] }>;

/**
 * A text after a photo. The requests it cannot apply are answered here and leave the others to the usual checks: all of those that name no product after a
 * photo that gave none, a value the product of the last photo does not have, and a product of an earlier photo the order already has.
 */
function laterMessage(requests: readonly VerifiedRequest[], read: readonly VerifiedRequest[], env: Env): Later {
  const { snapshot } = env;
  if (snapshot.messageKind !== "text") return { requests, actions: [] };
  const originals = new Map(read.map(({ request }) => [request.request, request.target]));
  const targetOf = (entry: VerifiedRequest) => originals.get(entry.request.request) ?? entry.request.target;
  const lost = snapshot.previousWasPhoto === true && snapshot.lastPhoto.kind === "not_identified"
    ? requests.filter((entry) => afterPhotoKinds.has(entry.request.kind) && !namesWords(targetOf(entry))) : [];
  const [first, ...others] = lost;
  const actions: CheckedAction[] = first ? [withAbsorbed(problem(first, { kind: "variant_only" }, "variant_only", null), others.length ? others.map(({ request }) => request.request) : undefined)] : [];
  const rest = requests.filter((entry) => !lost.includes(entry));
  const answered = new Set<VerifiedRequest>();
  for (const entry of rest) {
    const action = repeatsEarlierPhoto(entry, targetOf(entry), env) ?? refusedValue(entry, targetOf(entry), env);
    if (!action) continue;
    answered.add(entry);
    actions.push(action);
  }
  return { requests: rest.filter((entry) => !answered.has(entry)), actions };
}

/** A product of an earlier photo that is already in the order, asked again without saying how many, adds nothing; a price said with it is noted on its line. */
function repeatsEarlierPhoto(said: Said, target: ExtractedRequest["target"], env: Env): CheckedAction | null {
  const { request } = said;
  if (request.kind !== "add" || request.quantity !== null || target.kind !== "product") return null;
  const found = env.snapshot.photo?.refs.get(target.ref);
  if (!found || found.current) return null;
  const lines = env.snapshot.items.filter((item) => {
    const product = item.productId === found.productId ? productOfItem(item, env.snapshot) : undefined;
    if (!product) return false;
    const choices = choicesFor(request, product, env);
    return !choices.some(({ name }) => name === "") && !conflictsWithKnown(item.variantAttributes, choices);
  });
  const [line, ...others] = lines;
  if (!line) return null;
  if (!request.price) return checked(said, report({ kind: "no_intent" }), signalsOf(said, "named"));
  if (others.length > 0) return problem(said, { kind: "unclear_item", orderId: null, namedItem: false, namedProductId: found.productId }, "unclear_item", null);
  return checkPrice({ ...said, request: { ...request, target: { kind: "item", ref: line.ref, named: null } } }, env);
}

/** The product a request with no name points at. */
function unnamedTargetProducts(target: ExtractedRequest["target"], snapshot: CheckSnapshot): readonly ProductId[] {
  const itemProduct = (ref: string) => itemOfRef(ref, snapshot)?.productId;
  const pendingProducts = (find: (entry: CheckSnapshot["pendings"][number]) => boolean) => {
    const entry = snapshot.pendings.find(find);
    return entry ? productsOfPending(entry.pending) : [];
  };
  switch (target.kind) {
    case "item": return [itemProduct(target.ref)].flatMap((id) => id ?? []);
    case "pending": return pendingProducts((entry) => entry.ref === target.ref);
    case "context": {
      if (target.basis === "only_item") return [itemProduct(target.ref)].flatMap((id) => id ?? []);
      return target.basis === "last_photo" && snapshot.lastPhoto.kind === "product" ? [snapshot.lastPhoto.productId] : [];
    }
    case "photo_just_sent": {
      const left = snapshot.photoJustSent;
      if (left?.kind === "pending") return pendingProducts((entry) => entry.pending.id === left.pendingId);
      if (left?.kind === "item") return [snapshot.items.find((item) => item.variantId === left.variantId)?.productId].flatMap((id) => id ?? []);
      return snapshot.lastPhoto.kind === "product" ? [snapshot.lastPhoto.productId] : [];
    }
    default: return [];
  }
}

/**
 * A value the last photo's product does not have, in a text that names no product: it changes no line. When the product has the option, the seller reads today's
 * variant that is not sold; when it has none, a doubt, because the value may be another product's. The pending the message is about, if any, keeps every
 * option it lacks as refused.
 */
function refusedValue(said: Said, target: ExtractedRequest["target"], env: Env): CheckedAction | null {
  const { request } = said;
  const { snapshot } = env;
  const { lastPhoto } = snapshot;
  if (!snapshot.photo || lastPhoto.kind !== "product" || request.values.length === 0 || namesWords(target)) return null;
  if (request.kind !== "add" && request.kind !== "change_variant" && request.kind !== "complete_pending") return null;
  if (!unnamedTargetProducts(target, snapshot).includes(lastPhoto.productId)) return null;
  const product = snapshot.products.find((candidate) => candidate.productId === lastPhoto.productId);
  const resolution = resolutionOf(request, env);
  if (!product || resolution?.kind !== "chosen" || resolution.productId !== product.productId) return null;
  const lacked = (resolution.unmatched ?? []).filter(({ text }) => !soldAsWritten(product, text));
  const missing = lacked.find(({ attribute }) => attribute !== undefined && attribute !== null);
  const foreign = lacked.find((value) => (value.attribute === undefined || value.attribute === null) && !nameHolds(product, value.text));
  if (!missing && !foreign) return null;
  const pendingId = refusedPending(request, target, product.productId, snapshot)?.id ?? null;
  if (!missing) {
    return checked(said, { kind: "refuse_value", pendingId, options: [null], outcome: { kind: "reader_doubt", orderId: null } }, signalsOf(said, "context"),
      { urgent: { problem: "reader_doubt", question: null } });
  }
  const urgent = variantProblem(product, "variant_not_available", {}, choicesFor(request, product, env), snapshot.language);
  const [option = null, ...others] = [...new Set([...lacked.flatMap(({ attribute }) => attribute ?? []), ...(foreign ? [null] : [])])];
  return checked(said, { kind: "refuse_value", pendingId, options: [option, ...others],
    outcome: { kind: "variant_not_available", productId: product.productId, identification: identificationOf(product) } }, signalsOf(said, "context"), { urgent });
}

/**
 * The pending a refused value belongs to: the one the request cites; none when it is about an order line; the one the photo just left; otherwise the
 * product's pending when there is exactly one.
 */
function refusedPending(request: ExtractedRequest, target: ExtractedRequest["target"], productId: ProductId, snapshot: CheckSnapshot): StoredChatPending | undefined {
  if (target.kind === "pending") return snapshot.pendings.find((entry) => entry.ref === target.ref)?.pending;
  const left = snapshot.photoJustSent;
  const onLine = target.kind === "item" || (target.kind === "context" && target.basis === "only_item") || (target.kind === "photo_just_sent" && left?.kind === "item")
    || (request.kind === "change_variant" && snapshot.items.some((item) => item.productId === productId));
  if (onLine) return undefined;
  const mine = snapshot.pendings.map((entry) => entry.pending).filter((pending) => productsOfPending(pending).includes(productId));
  const justLeft = left?.kind === "pending" ? mine.find((pending) => pending.id === left.pendingId) : undefined;
  return justLeft ?? (mine.length === 1 ? mine[0] : undefined);
}

const referencesOf = (requests: readonly VerifiedRequest[], resolutions: readonly ProductResolution[], snapshot: CheckSnapshot) => (snapshot.photo
  ? resolveReferences(requests, resolutions, { photo: snapshot.photo, products: snapshot.products, shownIds: [...shownProductIds(snapshot)] })
  : { requests, resolutions, unproven: new Set<RequestRef>() });

const photoReadingOf = (requests: readonly VerifiedRequest[], resolutions: readonly ProductResolution[], snapshot: CheckSnapshot): PhotoReading | null => (snapshot.photo
  ? readPhotoRequests(requests, resolutions, { photo: snapshot.photo, products: snapshot.products, shownIds: [...shownProductIds(snapshot)],
    itemProducts: new Map(snapshot.items.map((item) => [item.ref as string, item.productId])),
    pendingProducts: new Map(snapshot.pendings.map(({ ref, pending }) => [ref as string, productsOfPending(pending)])) })
  : null);

const doubted = (said: Said): CheckedAction => problem(said, { kind: "reader_doubt", orderId: null }, "reader_doubt", null);

const lostValue = (): CheckedAction => doubted({ complete: true, request: { request: "R0" as RequestRef, kind: "add", target: { kind: "photo_same_message" }, values: [], quantity: null, price: null, changeVerb: null } });

/** The snapshot where the photo shows these products: its own one, or the ones the decision reached from its search. */
function showing(snapshot: CheckSnapshot, shown: readonly ProductId[]): CheckSnapshot {
  return { ...snapshot, products: snapshot.products.map((product): CheckProduct => {
    const same = snapshot.photo?.sameModels.find(({ productId }) => productId === product.productId);
    const isShown = shown.includes(product.productId);
    const identification = isShown && !product.identification && same ? { method: "visual" as const, productId: product.productId, confidence: same.confidence as MatchConfidence } : product.identification;
    return { ...product, shown: isShown, identification };
  }) };
}

function checkDirected(directive: PhotoDirective, env: Env): readonly CheckedAction[] {
  const { entry } = directive;
  switch (directive.kind) {
    case "withhold": return [doubted(entry)];
    case "report": return directive.problem === "doubt" ? [doubted(entry)]
      : [checked(entry, unrecognized("photo", quantityOf(entry.request) ?? 1), signalsOf(entry, "photo_same_message"), { urgent: { problem: "not_identified", question: null } })];
    case "no_value": return [refusedOnPhoto(directive, { ...env, snapshot: showing(env.snapshot, [directive.productId]) })];
    case "no_product": return [askedNotFound(directive, env)];
    case "offer": {
      const asked = offered(entry, { request: entry.request.request, kind: "between", productIds: directive.productIds }, quantityOf(entry.request) ?? 1, env.snapshot, 1);
      return [asked.urgent?.question ? { ...asked, asks: asked.urgent.question } : asked];
    }
    case "choose": {
      const resolutions = directive.resolution ? [...env.resolutions.filter(({ request }) => request !== entry.request.request), directive.resolution] : env.resolutions;
      return checkOne(entry, { ...env, resolutions, snapshot: showing(env.snapshot, directive.shown) });
    }
  }
}

/** The photo's product lacks a value of the request: it waits for one that is sold, keeping the rest of what was said. */
function refusedOnPhoto(directive: Extract<PhotoDirective, { kind: "no_value" }>, env: Env): CheckedAction {
  const { entry, refused, offered } = directive;
  const { snapshot } = env;
  const product = snapshot.products.find((candidate) => candidate.productId === directive.productId);
  const quantity = quantityOf(entry.request);
  if (!product || !product.sellable || quantity === null) return checkOne(entry, env)[0]!;
  const identification = identificationOf(product);
  const signals = signalsOf(entry, "photo_same_message");
  const stated = entry.request.price ? statedOf(entry.request.price) : null;
  const known = resolveVariant(product, {}, [...shownVariantChoices(product).filter(({ name }) => !refused.includes(name)), ...directive.known]).known;
  const question: SuggestedQuestion = { language: snapshot.language, kind: "variant_unavailable", product: product.name, asked: directive.asked, attribute: offered.attribute, values: questionValues(offered.values) };
  const urgent: Urgent = { problem: "variant_not_available", question };
  const fresh: ResolvedChatAction = { kind: "draft_pending", draft: { subject: { kind: "variant", productId: product.productId }, known, quantity,
    price: stated ? pendingPriceOf(stated, quantity, product) : null, problem: "variant_not_available", identification, refusedOptions: refused, offered } };
  const matched = matchPendings(product, directive.known, snapshot);
  if (matched.kind === "several") return checked(entry, report({ kind: "variant_for_several_pendings", ...describePendings(matched.pendings) }), signals, { urgent: { problem: "variant_for_several_pendings", question: null } });
  if (matched.kind === "none") return checked(entry, fresh, signals, { urgent, asks: question });
  const advance: AdvanceRequest = { pendingId: matched.pending.id, mode: "total", product, productId: product.productId, identification, values: directive.known,
    quantity: entry.request.quantity?.value ?? null, price: stated, refused, offered };
  return checked(entry, { kind: "advance_pending", request: advance, otherwise: fresh }, signals, { urgent, asks: question });
}

/** No product of the model has the asked value: a choice between the ones there are, which only a value they sell or a product named completes. */
function askedNotFound(directive: Extract<PhotoDirective, { kind: "no_product" }>, env: Env): CheckedAction {
  const { entry } = directive;
  const { snapshot } = env;
  const [first] = directive.productIds.flatMap((productId) => snapshot.products.find((product) => product.productId === productId) ?? []);
  const quantity = quantityOf(entry.request) ?? 1;
  if (!first) return checkOne(entry, env)[0]!;
  const stated = entry.request.price ? statedOf(entry.request.price) : null;
  const question = whichProduct(directive.productIds, snapshot);
  return checked(entry, { kind: "draft_pending", draft: { subject: { kind: "product", candidates: directive.productIds },
    known: Object.fromEntries(directive.known.map(({ name, value }) => [name, value])), quantity, price: stated ? pendingPriceOf(stated, quantity, first) : null,
    problem: "asked_variant_not_found", identification: null, refusedOptions: [null] } }, signalsOf(entry, "photo_same_message"),
  { urgent: { problem: "asked_variant_not_found", question }, ...(question ? { asks: question } : {}) });
}

/** The action that folded other requests of the message answers for them: they are not lost. */
const withAbsorbed = (action: CheckedAction, refs: readonly RequestRef[] | undefined): CheckedAction => (refs ? { ...action, absorbed: refs } : action);

/**
 * In a product photo's message, a quantity or variant request that points at an order line of another product, without the buyer naming it,
 * is about the shown product: the photo is the request. It becomes an add of the shown product, or, when the order already has a single line of it,
 * the same request on that line; with several lines of the shown product it stays as read.
 */
function photoRetargeted(verified: VerifiedRequest, snapshot: CheckSnapshot): VerifiedRequest {
  const { request } = verified;
  if (snapshot.messageKind !== "photo_product" || (request.kind !== "change_quantity" && request.kind !== "change_variant")) return verified;
  if (request.quantity?.mode === "decrease") return verified;
  const { target } = request;
  const aimed = target.kind === "item" && target.named === null ? itemOfRef(target.ref, snapshot)
    : target.kind === "context" && target.basis === "only_item" ? itemOfRef(target.ref, snapshot) : undefined;
  const shownIds = shownProductIds(snapshot);
  if (!aimed || isLineOf(aimed, shownIds, snapshot)) return verified;
  const lines = linesOf(shownIds, snapshot);
  const [line, ...more] = lines;
  if (!line) return { ...verified, request: { ...request, kind: "add", target: { kind: "photo_same_message" } } };
  if (more.length > 0) return verified;
  return { ...verified, request: { ...request, target: { kind: "item", ref: line.ref, named: null } } };
}

/**
 * In a text right after a product photo that left a pending or an item, a set quantity that does not name its target (the model took the only item or a line from
 * the context) is about what the photo left: the model's choice of another line is not what the buyer said. It becomes a quantity for the photo just sent, only as certain as a context target («Con duda»).
 * Unnamed is what the extraction said (`extracted`, before the resolution took the name away): a line the buyer named stays on that line, whatever the resolution says.
 */
function justSentRetargeted(verified: VerifiedRequest, extracted: VerifiedRequest, snapshot: CheckSnapshot): VerifiedRequest {
  const { request } = verified;
  if (snapshot.photoJustSent === null || request.kind !== "change_quantity" || request.quantity?.mode !== "set") return verified;
  const { target } = extracted.request;
  // A context target with a concrete other source (a product mentioned in a recent message) is the model's own choice: it is not retargeted.
  const unnamed = (target.kind === "context" && target.basis !== "mentioned_product") || target.kind === "none" || ((target.kind === "item" || target.kind === "pending") && target.named === null);
  return unnamed ? { ...verified, request: { ...request, target: { kind: "photo_just_sent" } } } : verified;
}

/**
 * In a product photo's message, an add that carries values and names words the resolution found no product for is the caption of the photo («M negro»):
 * it speaks about the shown product, not about another one.
 */
function shownIfUnresolved(verified: VerifiedRequest, resolutions: readonly ProductResolution[], snapshot: CheckSnapshot): VerifiedRequest {
  const { request } = verified;
  // With a value the photo contradicts, the name may be of a product the store does not have: the photo's table says what it is about.
  if (snapshot.photo?.askedValues.some(({ inPhoto }) => inPhoto === "no")) return verified;
  if (snapshot.messageKind !== "photo_product" || request.kind !== "add" || request.target.kind !== "named" || request.values.length === 0) return verified;
  const resolution = resolutions.find((candidate) => candidate.request === request.request);
  return resolution?.kind === "none" ? { ...verified, request: { ...request, target: { kind: "photo_same_message" } } } : verified;
}

/** The products an order line or a pending stands for; null when it has none the resolution could choose (an item with no product). */
function productsOfReference(target: Extract<ExtractedRequest["target"], { kind: "item" | "pending" }>, snapshot: CheckSnapshot): readonly ProductId[] | null {
  if (target.kind === "item") {
    const item = itemOfRef(target.ref, snapshot);
    return item?.productId ? [item.productId] : null;
  }
  const pending = snapshot.pendings.find((entry) => entry.ref === target.ref)?.pending;
  if (!pending) return null;
  return pending.subject.kind === "variant" ? [pending.subject.productId] : pending.subject.candidates;
}

/**
 * A reference counts as named only when the resolution of the name the model quoted for it chose that line's or pending's product (code compares no
 * words): a pronoun or a demonstrative resolves to nothing, so the target stays taken from context, which never goes beyond «Con duda». A resolution
 * that is `between` several products counts only when exactly one line or pending of the order fits it.
 */
function namedOnlyIfResolved(verified: VerifiedRequest, resolutions: readonly ProductResolution[], snapshot: CheckSnapshot): VerifiedRequest {
  const { target } = verified.request;
  if ((target.kind !== "item" && target.kind !== "pending") || target.named === null) return verified;
  const products = productsOfReference(target, snapshot);
  if (products === null) return verified;
  const resolution = resolutions.find((candidate) => candidate.request === verified.request.request);
  const fits = (ids: readonly ProductId[]) => ids.some((id) => products.includes(id));
  const naming = resolution?.kind === "chosen" ? resolution.namesProduct !== false && fits([resolution.productId])
    : resolution?.kind === "between" && resolution.namesProduct !== false && fits(resolution.productIds) && referencesFitting(target.kind, resolution.productIds, snapshot) === 1;
  return naming ? verified : { ...verified, request: { ...verified.request, target: { ...target, named: null } } };
}

const referencesFitting = (kind: "item" | "pending", ids: readonly ProductId[], snapshot: CheckSnapshot): number => kind === "item"
  ? snapshot.items.filter((item) => item.productId !== null && ids.includes(item.productId)).length
  : snapshot.pendings.filter(({ pending }) => (pending.subject.kind === "variant" ? [pending.subject.productId] : pending.subject.candidates).some((id) => ids.includes(id))).length;

/** The product a request names, when its resolution chose one. */
const chosenProductOf = (request: ExtractedRequest, resolutions: readonly ProductResolution[]): ProductId | null => {
  const resolution = resolutions.find((entry) => entry.request === request.request);
  return resolution?.kind === "chosen" ? resolution.productId : null;
};

/** The product a named add of the message adds, when its resolution chose one. */
const addedProductOf = (entry: VerifiedRequest, resolutions: readonly ProductResolution[], snapshot: CheckSnapshot): ProductId | null => {
  const { kind, target } = entry.request;
  if (kind !== "add") return null;
  if (target.kind === "product") return snapshot.photo?.refs.get(target.ref)?.productId ?? null;
  return target.kind === "named" ? chosenProductOf(entry.request, resolutions) : null;
};

/** Every product a request of the message adds: the named one, or the products the photo shows when the add points at the photo. */
const addedProductsOf = (entry: VerifiedRequest, resolutions: readonly ProductResolution[], snapshot: CheckSnapshot): readonly ProductId[] => {
  if (entry.request.kind === "add" && entry.request.target.kind === "photo_same_message") return [...shownProductIds(snapshot)];
  const named = addedProductOf(entry, resolutions, snapshot);
  return named === null ? [] : [named];
};

/** The values a request's resolution mapped, and whether it left words unmapped or unmatched (those cannot be folded without being dropped). */
function mappedValuesOf(request: ExtractedRequest, resolutions: readonly ProductResolution[]): Readonly<{ values: readonly AttributeChoice[]; complete: boolean }> | null {
  const resolution = resolutions.find((entry) => entry.request === request.request);
  if (resolution?.kind !== "chosen") return null;
  const values = resolution.values.map(({ attribute, value }): AttributeChoice => ({ name: attribute, value }));
  return { values, complete: (resolution.unmatched ?? []).length === 0 && request.values.length <= values.length };
}

/**
 * A price or quantity request that speaks about the product another request of the same message adds is part of that add: checked on its own it would
 * look for a line the message itself is creating. It folds only when exactly one add of the message has that product (with several the request would belong to whichever came first, so it asks) and the order has no line and no pending of that product (otherwise it can find its own
 * target) and its values add nothing the add lacks or contradicts. The add keeps its own price and quantity when it has them; the folded request leaves no action.
 */
type Folded = Readonly<{ requests: readonly VerifiedRequest[]; absorbedBy: ReadonlyMap<RequestRef, readonly RequestRef[]>; contextual: ReadonlySet<RequestRef> }>;

const absorb = (absorbedBy: Map<RequestRef, readonly RequestRef[]>, into: RequestRef, ref: RequestRef): void => {
  absorbedBy.set(into, [...(absorbedBy.get(into) ?? []), ref, ...(absorbedBy.get(ref) ?? [])]);
};

/** Folds the requests of one message that speak about what another request of the same message creates or completes, so that none is counted twice or looks for a target the message itself is making. */
function foldSameMessage(requests: readonly VerifiedRequest[], resolutions: readonly ProductResolution[], snapshot: CheckSnapshot, referenced: ReadonlyMap<RequestRef, ProductRef>): Folded {
  const absorbedBy = new Map<RequestRef, readonly RequestRef[]>();
  const contextual = new Set<RequestRef>();
  const named = foldIntoNamedAdds(requests, resolutions, snapshot, absorbedBy);
  const photo = foldIntoPhotoAdd(named, resolutions, snapshot, referenced, absorbedBy);
  const pending = foldIntoCompletions(photo, snapshot, absorbedBy, contextual);
  return { requests: foldOtherCurrency(foldSameQuantity(pending, referenced, resolutions, snapshot, absorbedBy), snapshot, absorbedBy), absorbedBy, contextual };
}

const photoKinds: ReadonlySet<ExtractedRequest["kind"]> = new Set(["mention_price", "change_quantity", "change_variant"]);
const aimsAtPhoto = (request: ExtractedRequest): boolean => request.target.kind === "photo_same_message" && photoKinds.has(request.kind) && request.quantity?.mode !== "decrease";

/** A named add whose resolution is undecided between products that include a shown one: it is the photo's add, though it cannot take a fold. */
const betweenShown = (entry: VerifiedRequest, resolutions: readonly ProductResolution[], shownIds: ReadonlySet<ProductId>): boolean => {
  const resolution = resolutions.find((candidate) => candidate.request === entry.request.request);
  return entry.request.kind === "add" && entry.request.target.kind === "named" && resolution?.kind === "between" && resolution.productIds.some((id) => shownIds.has(id));
};

/**
 * A price, quantity or variant the caption gives for the photo itself is part of the photo's add: the one add of the message that adds the shown product (pointing at
 * the photo or naming it) carries it (values merged, the add keeps its own price and quantity when it has them). With no add in the message, the order's single line of
 * the shown product takes the request; with no line the first such request becomes the add; with several lines it stays as read, never a silent add. Nothing folds into an add when the order already has a line or pending of the shown
 * product (the request keeps its own target), nor into a named add still undecided between products.
 * A request that asks for the same values the shown product lacks as the add of a same model is part of that add, whatever it points at. The others go to the add of
 * the shown product; to the same model's when the message adds nothing of the shown one and none of them came from a reference.
 */
function foldIntoPhotoAdd(requests: readonly VerifiedRequest[], resolutions: readonly ProductResolution[], snapshot: CheckSnapshot, referenced: ReadonlyMap<RequestRef, ProductRef>, absorbedBy: Map<RequestRef, readonly RequestRef[]>): readonly VerifiedRequest[] {
  if (snapshot.messageKind !== "photo_product") return requests;
  const shownIds = shownProductIds(snapshot);
  const aimed = requests.filter((entry) => aimsAtPhoto(entry.request));
  const ofShown = requests.filter((entry) => {
    const named = addedProductOf(entry, resolutions, snapshot);
    return (entry.request.kind === "add" && entry.request.target.kind === "photo_same_message") || (named !== null && shownIds.has(named)) || betweenShown(entry, resolutions, shownIds);
  });
  // The other adds that still point at a reference are of a same model of this photo.
  const ofSameModel = requests.filter((entry) => !ofShown.includes(entry) && entry.request.kind === "add" && entry.request.target.kind === "product");
  const asksSame = (entry: VerifiedRequest) => ofSameModel.some((add) => asksTheSame(entry.request, add.request, resolutions, snapshot, ofShown.length > 0));
  const namesShown = aimed.some((entry) => referenced.has(entry.request.request) && !asksSame(entry));
  const goesToSame = (entry: VerifiedRequest) => asksSame(entry) || (ofSameModel.length > 0 && ofShown.length === 0 && !namesShown);
  const same = foldAimed(requests, aimed.filter(goesToSame), ofSameModel, resolutions, snapshot, absorbedBy);
  return foldAimed(same, aimed.filter((entry) => !goesToSame(entry)), ofShown, resolutions, snapshot, absorbedBy);
}

/** Whether a request asks for what an add of a same model asks and the shown product lacks: it then speaks about that add. */
function asksTheSame(request: ExtractedRequest, add: ExtractedRequest, resolutions: readonly ProductResolution[], snapshot: CheckSnapshot, addsShown: boolean): boolean {
  const [shown, ...others] = snapshot.products.filter((product) => product.shown);
  if (!shown || others.length > 0 || add.values.length === 0 || !snapshot.photo) return false;
  const lacked = (of: ExtractedRequest) => lackedValues(of, shown, snapshot.photo!.askedValues, resolutions);
  const mine = lacked(request);
  const theirs = lacked(add);
  const words = (of: ExtractedRequest) => of.values.map(({ valueWords }) => folded(valueWords.text));
  const within = (some: readonly string[], all: readonly string[]) => some.every((value) => all.includes(value));
  return mine.length === theirs.length && within(mine, theirs) && (within(words(request), words(add)) || within(words(add), words(request))) && (!addsShown || mine.length > 0);
}

/** Folds the aimed requests into the one add they speak about, or without one into the line or the add the shown product gives them. */
function foldAimed(requests: readonly VerifiedRequest[], aimed: readonly VerifiedRequest[], photoAdds: readonly VerifiedRequest[], resolutions: readonly ProductResolution[],
  snapshot: CheckSnapshot, absorbedBy: Map<RequestRef, readonly RequestRef[]>): readonly VerifiedRequest[] {
  const shownIds = shownProductIds(snapshot);
  if (aimed.length === 0 || photoAdds.length > 1) return requests;
  const [first] = aimed;
  const [existing] = photoAdds;
  const lines = linesOf(shownIds, snapshot);
  const [line] = lines;
  const pendingOfShown = snapshot.pendings.some((entry) => productsOfPending(entry.pending).some((id) => shownIds.has(id)));
  if (existing && (lines.length > 0 || pendingOfShown || betweenShown(existing, resolutions, shownIds))) return requests;
  if (!existing && pendingOfShown) return requests;
  if (!existing && lines.length > 1) return requests;
  if (!existing && line) {
    return requests.map((entry) => (aimed.includes(entry) ? { ...entry, request: { ...entry.request, target: { kind: "item", ref: line.ref, named: null } } } : entry));
  }
  const base: VerifiedRequest | undefined = existing ?? (first ? { ...first, request: { ...first.request, kind: "add" } } : undefined);
  if (!base) return requests;
  const origin = existing ?? first;
  const folding = aimed.filter((entry) => entry !== origin);
  const merged = folding.reduce((add, other) => {
    if ((add.request.price !== null && other.request.price !== null) || (add.request.quantity !== null && other.request.quantity !== null)) return add;
    absorb(absorbedBy, base.request.request, other.request.request);
    const values = [...add.request.values, ...other.request.values.filter((value) => !add.request.values.some((have) => folded(have.valueWords.text) === folded(value.valueWords.text)))];
    return { complete: add.complete && other.complete, request: { ...add.request, values, price: add.request.price ?? other.request.price, quantity: add.request.quantity ?? other.request.quantity } };
  }, base);
  const gone = new Set(absorbedBy.get(base.request.request) ?? []);
  return requests.flatMap((entry) => (entry === origin ? [merged] : gone.has(entry.request.request) ? [] : [entry]));
}

/** The pending a quantity request points at, by its reference or as the one the photo just sent left. */
function pendingIdOf(request: ExtractedRequest, snapshot: CheckSnapshot): string | undefined {
  const { target } = request;
  if (target.kind === "pending") return snapshot.pendings.find((entry) => entry.ref === target.ref)?.pending.id;
  return target.kind === "photo_just_sent" && snapshot.photoJustSent?.kind === "pending" ? snapshot.photoJustSent.pendingId : undefined;
}

const sameQuote = (one: { source: string; text: string }, other: { source: string; text: string }): boolean => one.source === other.source && folded(one.text) === folded(other.text);

/**
 * A quantity change of a pending that the same message completes is part of that completion, whatever order the model listed them in: the completion takes the
 * quantity (an add on top of the pending's units), «Con duda» unless the change named the pending with set wording. When the completion states its own quantity with
 * the very words of the change, the change is the same words read twice: it is absorbed and counts once.
 */
function foldIntoCompletions(requests: readonly VerifiedRequest[], snapshot: CheckSnapshot, absorbedBy: Map<RequestRef, readonly RequestRef[]>, contextual: Set<RequestRef>): readonly VerifiedRequest[] {
  const gone = new Set<VerifiedRequest>();
  const rewritten = new Map<VerifiedRequest, VerifiedRequest>();
  for (const complete of requests) {
    const { request } = complete;
    const target = request.target;
    if (request.kind !== "complete_pending" || target.kind !== "pending") continue;
    const pending = snapshot.pendings.find((entry) => entry.ref === target.ref)?.pending;
    if (!pending) continue;
    const change = requests.find((entry) => !gone.has(entry) && entry.request.kind === "change_quantity" && entry.request.quantity !== null && entry.request.quantity.mode !== "decrease"
      && entry.request.values.length === 0 && entry.request.price === null && pendingIdOf(entry.request, snapshot) === pending.id);
    const wanted = change?.request.quantity;
    if (!change || !wanted) continue;
    if (request.quantity && !sameQuote(request.quantity.quote, wanted.quote)) continue;
    gone.add(change);
    absorb(absorbedBy, request.request, change.request.request);
    if (request.quantity) continue;
    const units = wanted.mode === "add" ? pending.quantity + wanted.value : wanted.value;
    const aimed = change.request.target;
    if (wanted.mode === "add" || aimed.kind !== "pending" || aimed.named === null) contextual.add(request.request);
    rewritten.set(complete, { ...complete, complete: complete.complete && change.complete, request: { ...request, quantity: { value: units, mode: "set", quote: wanted.quote } } });
  }
  return requests.filter((entry) => !gone.has(entry)).map((entry) => rewritten.get(entry) ?? entry);
}

const quantityKinds: ReadonlySet<ExtractedRequest["kind"]> = new Set(["add", "change_quantity"]);
/** The same line, pending or kind of target, whatever words each request used to name it. */
const sameTarget = (one: ExtractedRequest["target"], other: ExtractedRequest["target"]): boolean => {
  const refOf = (target: ExtractedRequest["target"]): string | undefined => ("ref" in target ? target.ref : undefined);
  return one.kind === other.kind && refOf(one) === refOf(other) && one.kind !== "named";
};
/**
 * Two quantity requests of one message that point at the same target and carry the very same quantity words and mode are the same words read twice (an intent «2» and an intent «pásame 2 de esos»):
 * the first answers for both, so the quantity is applied, or asked about, once. Values and prices make a request its own, and a different target is another request.
 */
function foldSameQuantity(requests: readonly VerifiedRequest[], referenced: ReadonlyMap<RequestRef, ProductRef>, resolutions: readonly ProductResolution[], snapshot: CheckSnapshot, absorbedBy: Map<RequestRef, readonly RequestRef[]>): readonly VerifiedRequest[] {
  const plain = (entry: VerifiedRequest): boolean => quantityKinds.has(entry.request.kind) && entry.request.quantity !== null && entry.request.values.length === 0 && entry.request.price === null;
  // Two requests that pointed at one reference have the same target, though they are read as that product named.
  const onSameReference = (one: VerifiedRequest, other: VerifiedRequest): boolean => {
    const ref = referenced.get(one.request.request);
    return ref !== undefined && referenced.get(other.request.request) === ref;
  };
  const hasLine = ({ request }: VerifiedRequest): boolean => {
    if (request.target.kind !== "named") return false;
    const productId = chosenProductOf(request, resolutions);
    // Of a product in this photo whose variant is unknown no line is its own: which one the add would use is still to be asked.
    const shownUnknown = productId !== null && snapshot.products.some((product) => product.productId === productId && product.shown) && photoVariantOf(productId, snapshot) === null;
    return productId !== null && !shownUnknown && linesOf([productId], snapshot).length > 0;
  };
  const gone = new Set<VerifiedRequest>();
  requests.forEach((entry, index) => {
    for (const other of requests.slice(index + 1)) {
      if (gone.has(entry) || !plain(entry)) return;
      const { quantity } = other.request;
      if (gone.has(other) || !plain(other) || !quantity || !entry.request.quantity) continue;
      if (quantity.value !== entry.request.quantity.value || quantity.mode !== entry.request.quantity.mode || !sameQuote(quantity.quote, entry.request.quantity.quote)
        || !(sameTarget(entry.request.target, other.request.target) || onSameReference(entry, other))) continue;
      // Of an add and a change on a reference the add stays, as it names the product to add; with a line of that product in the order, the change of it stays.
      const [add, change] = entry.request.kind === "add" ? [entry, other] : [other, entry];
      const [kept, absorbed] = !onSameReference(entry, other) || add.request.kind !== "add" || change.request.kind === "add" ? [entry, other]
        : hasLine(change) ? [change, add] : [add, change];
      gone.add(absorbed);
      absorb(absorbedBy, kept.request.request, absorbed.request.request);
    }
  });
  return requests.filter((entry) => !gone.has(entry));
}

/** A price in another currency is dropped: when the order has no line for it to land on, another request of the message answers for it instead of reporting «no open order». */
function foldOtherCurrency(requests: readonly VerifiedRequest[], snapshot: CheckSnapshot, absorbedBy: Map<RequestRef, readonly RequestRef[]>): readonly VerifiedRequest[] {
  if (snapshot.order === "open") return requests;
  const dropped = (entry: VerifiedRequest): boolean => entry.request.kind === "mention_price" && entry.request.price?.currency === "other" && entry.request.quantity === null && entry.request.values.length === 0;
  const [into] = requests.filter((entry) => !dropped(entry));
  if (!into) return requests;
  requests.filter(dropped).forEach((entry) => absorb(absorbedBy, into.request.request, entry.request.request));
  return requests.filter((entry) => !dropped(entry));
}

function foldIntoNamedAdds(requests: readonly VerifiedRequest[], resolutions: readonly ProductResolution[], snapshot: CheckSnapshot, absorbedBy: Map<RequestRef, readonly RequestRef[]>): readonly VerifiedRequest[] {
  const addedProduct = (entry: VerifiedRequest): ProductId | null => addedProductOf(entry, resolutions, snapshot);
  const addsOf = (productId: ProductId): number => requests.filter((other) => addedProduct(other) === productId).length;
  const folds = (entry: VerifiedRequest, add: VerifiedRequest): boolean => {
    const { request } = entry;
    if ((request.kind !== "mention_price" && request.kind !== "change_quantity") || request.target.kind !== "named" || request.quantity?.mode === "decrease") return false;
    const productId = chosenProductOf(request, resolutions);
    if (productId === null || productId !== addedProduct(add) || addsOf(productId) !== 1) return false;
    if (linesOf([productId], snapshot).length > 0 || snapshot.pendings.some((entry) => productsOfPending(entry.pending).includes(productId))) return false;
    const mine = mappedValuesOf(request, resolutions);
    // An add on a reference may have no resolution of its own: it has no values, which is no reason to refuse the fold.
    const theirs = mappedValuesOf(add.request, resolutions) ?? (add.request.target.kind === "product" && add.request.values.length === 0 ? { values: [], complete: true } : null);
    if (!mine?.complete || !theirs) return false;
    if (!mine.values.every((choice) => theirs.values.some((other) => folded(other.name) === folded(choice.name) && folded(other.value) === folded(choice.value)))) return false;
    return (request.price === null || add.request.price === null) && (request.quantity === null || add.request.quantity === null);
  };
  const absorbed = new Set<VerifiedRequest>();
  const merged = requests.map((entry) => {
    if (addedProduct(entry) === null) return entry;
    return requests.filter((other) => other !== entry && !absorbed.has(other) && folds(other, entry)).reduce((add, other) => {
      absorbed.add(other);
      absorb(absorbedBy, entry.request.request, other.request.request);
      return { complete: add.complete && other.complete, request: { ...add.request, price: add.request.price ?? other.request.price, quantity: add.request.quantity ?? other.request.quantity } };
    }, entry);
  });
  return merged.filter((entry) => !absorbed.has(entry));
}

const shownProductIds = (snapshot: CheckSnapshot): ReadonlySet<ProductId> => new Set(snapshot.products.filter((product) => product.shown).map((product) => product.productId));

/** Whether a request speaks about the products the photo shows, by what it points at and not by its kind: a request about another line or pending leaves the photo to be added. */
function coversShown(request: ExtractedRequest, snapshot: CheckSnapshot, resolutions: readonly ProductResolution[]): boolean {
  if (!coversShownProduct.has(request.kind)) return false;
  if (request.kind === "add") return true;
  const shownIds = shownProductIds(snapshot);
  const { target } = request;
  switch (target.kind) {
    case "photo_same_message": return true;
    case "item": case "context": {
      if (target.kind === "context" && target.basis !== "only_item") return false;
      const productId = itemOfRef(target.ref, snapshot)?.productId;
      return productId != null && shownIds.has(productId);
    }
    case "pending": {
      const subject = snapshot.pendings.find((entry) => entry.ref === target.ref)?.pending.subject;
      return subject !== undefined && (subject.kind === "variant" ? shownIds.has(subject.productId) : subject.candidates.some((id) => shownIds.has(id)));
    }
    case "named": {
      const resolution = resolutions.find((entry) => entry.request === request.request);
      if (resolution?.kind === "chosen") return shownIds.has(resolution.productId);
      return resolution?.kind === "between" && resolution.productIds.some((id) => shownIds.has(id));
    }
    default: return false;
  }
}

/** The photo is the request: the products a product photo shows, added with the values of the variant the photo shows, for a message whose requests leave them out. */
export function checkShownPhoto(snapshot: CheckSnapshot, read: readonly VerifiedRequest[], stageResolutions: readonly ProductResolution[]): readonly CheckedAction[] {
  if (snapshot.messageKind !== "photo_product") return [];
  const { requests, resolutions } = referencesOf(read, stageResolutions, snapshot);
  const retargeted = requests.map((entry) => photoRetargeted(shownIfUnresolved(namedOnlyIfResolved(entry, resolutions, snapshot), resolutions, snapshot), snapshot));
  // A request code adds for a lost value, or a doubt about it, answers for the photo too.
  const reading = photoReadingOf(retargeted, resolutions, snapshot);
  const covering = (reading?.requests ?? retargeted).some((entry) => coversShown(entry.request, snapshot, resolutions));
  if (covering || reading?.doubt) return [];
  const request: ExtractedRequest = { request: "R0" as ExtractedRequest["request"], kind: "add", target: { kind: "photo_same_message" }, values: [], quantity: null, price: null, changeVerb: null };
  const env: Env = { snapshot, resolutions: [], claims: new Map(), added: new Set() };
  return checkShown({ request, complete: true }, env, 1);
}

/** A remove or quantity change that lands on a pending, which lives without an order. */
function onPending(request: ExtractedRequest, env: Env): boolean {
  if (request.kind === "change_quantity") return pendingOfRequest(request, env) !== undefined || (request.target.kind === "photo_just_sent" && env.snapshot.photoJustSent?.kind === "pending");
  return request.kind === "remove" && (request.target.kind === "pending" || request.target.kind === "named") && pendingOfRequest(request, env) !== undefined;
}

/** A removal, a lower quantity, a variant change or a price of an order line: what an order that only takes additions refuses. */
const takesFromOrder = (request: ExtractedRequest): boolean => request.kind === "remove" || request.kind === "change_variant"
  || (request.kind === "mention_price" && request.target.kind !== "pending")
  || (request.kind === "change_quantity" && (request.quantity?.mode === "decrease" || request.quantity?.value === 0));

/**
 * A quantity that names neither a product nor the photo just sent, while the chat has several pendings and no line to fall back on, is about one of them and the code cannot tell which
 * (the model citing one pending for wording that names none is a guess, like a line picked from context): it asks, never updating a pending silently. A pending the buyer did name is not this.
 */
function unnamedAmongPendings(said: Said, env: Env): CheckedAction | null {
  const { request } = said;
  const { snapshot } = env;
  const { target } = request;
  if ((request.kind !== "change_quantity" && request.kind !== "add") || !request.quantity || request.values.length > 0 || snapshot.photoJustSent !== null || snapshot.pendings.length < 2) return null;
  // In a photo message the photo names the pending of the product it shows: a caption quantity cited to it is not unnamed.
  const shown = snapshot.messageKind === "photo_product" && target.kind === "pending" && snapshot.pendings.some((entry) => entry.ref === target.ref && productsOfPending(entry.pending).some((id) => shownProductIds(snapshot).has(id)));
  const unnamed = (target.kind === "pending" && target.named === null && !shown) || (snapshot.items.length === 0 && (target.kind === "none" || (target.kind === "context" && target.basis !== "mentioned_product")));
  if (!unnamed) return null;
  return problem(said, { kind: "unnamed_add" }, "unnamed_add", { language: snapshot.language, kind: "another_of_which" });
}

function checkOne(said: Said, env: Env): readonly CheckedAction[] {
  const { request } = said;
  const { snapshot } = env;
  const several = unnamedAmongPendings(said, env);
  if (several) return [several];
  if (itemKinds.has(request.kind) && snapshot.order !== "open" && !onPending(request, env)) {
    const blocked = snapshot.order === "closed" ? "order_closed" : "no_open_order";
    return [checked(said, { kind: "change_unfound_item", target: { kind: "unnamed" } }, signalsOf(said, "context"), { blocked })];
  }
  // Blocked as on a closed order, instead of asking which line is meant.
  if (snapshot.additionsOnly && takesFromOrder(request) && !onPending(request, env)) {
    return [checked(said, { kind: "change_unfound_item", target: { kind: "unnamed" }, refused: true }, signalsOf(said, "context"), { blocked: "order_closed" })];
  }
  const unclear = unnamedReference(said, env);
  if (unclear) return [unclear];
  switch (request.kind) {
    case "add": return checkAdd(said, env);
    case "remove": return [checkRemove(said, env)];
    case "change_quantity": return [checkQuantity(said, env)];
    case "change_variant": return [checkVariant(said, env)];
    case "mention_price": return [checkPrice(said, env)];
    case "complete_pending": return [checkComplete(said, env, env.contextual?.has(request.request) ? "context" : "named")];
    case "decline": return [checkDecline(said, env)];
    case "ready": return [checked(said, { kind: "ready" }, signalsOf(said, "named"))];
    case "payment_request": return [checked(said, report({ kind: "payment_requested", order: { kind: "none" }, productIds: [], unnamed: 0 }), signalsOf(said, "named"))];
    case "not_allowed": return [problem(said, { kind: "request_not_allowed", orderId: null }, "request_not_allowed", null, "named")];
  }
}

// ---- items ----

/**
 * A removal, quantity or price on an order line the buyer did not name, in an order with several lines that fit the request's values: no single reading is best unless a photo added that very line, so the seller is asked. «Con duda» is for a reference to the only product that can be meant.
 */
function unnamedReference(said: Said, env: Env): CheckedAction | null {
  const { request } = said;
  const { snapshot } = env;
  const { target } = request;
  const unnamed = (target.kind === "item" && target.named === null) || (target.kind === "context" && target.basis === "only_item");
  if (request.kind === "change_variant" || !itemKinds.has(request.kind) || !unnamed || snapshot.items.length < 2) return null;
  const fitting = snapshot.items.filter((line) => offersValues(line, (product) => choicesFor(request, product, env), snapshot));
  if (fitting.length < 2) return null;
  const item = itemOfRef(target.ref, snapshot);
  const { lastPhoto } = snapshot;
  if (item && lastPhoto.kind === "product" && lastPhoto.added && lastPhoto.productId === item.productId) return null;
  if (item?.productId != null && shownProductIds(snapshot).has(item.productId)) return null;
  return unfoundItem(said, { kind: "many", productId: null, named: false }, env);
}

type FoundItem =
  | Readonly<{ kind: "found"; item: CheckItem; named: boolean }>
  | Readonly<{ kind: "many"; productId: ProductId | null; named: boolean }>
  | Readonly<{ kind: "none"; productId: ProductId | null; named: boolean }>;

const itemOfRef = (ref: string, snapshot: CheckSnapshot): CheckItem | undefined => snapshot.items.find((item) => item.ref === ref);

/** The variant a photo says it shows: the one the photo shows, or the only one its product has. Null when the photo cannot tell, and for any other product. */
function photoVariantOf(productId: ProductId, snapshot: CheckSnapshot): VariantId | null {
  const product = snapshot.products.find((candidate) => candidate.productId === productId);
  if (!product?.shown) return null;
  return product.shownVariantId ?? (product.variants.length === 1 ? product.variants[0]!.variantId : null);
}

/** Whether an order line stands for what a request about these products means: a line of another variant than the one the photo shows does not. */
function isLineOf(item: CheckItem, productIds: ReadonlySet<ProductId> | readonly ProductId[], snapshot: CheckSnapshot): boolean {
  if (item.productId === null || !new Set(productIds).has(item.productId)) return false;
  const variantId = photoVariantOf(item.productId, snapshot);
  return variantId === null || item.variantId === variantId;
}

const linesOf = (productIds: ReadonlySet<ProductId> | readonly ProductId[], snapshot: CheckSnapshot): readonly CheckItem[] =>
  snapshot.items.filter((item) => isLineOf(item, productIds, snapshot));
const resolutionOf = (request: ExtractedRequest, env: Env): ProductResolution | undefined => env.resolutions.find((resolution) => resolution.request === request.request);

const folded = (text: string) => normalizeValue(text.trim());

/**
 * The buyer's value words as catalog choices. The resolution's mapping covers the words it mapped (values) or found in no value of the product (unmatched,
 * kept as the buyer's own text so the catalog check rejects them, unless the product sells that very value letter by letter); any other word is compared with the catalog letter by letter.
 */
function valueChoices(request: ExtractedRequest, product: ProductForReading, resolution: ProductResolution | undefined): readonly AttributeChoice[] {
  const mapped = resolution?.kind === "chosen" && resolution.productId === product.productId ? resolution
    : resolution?.kind === "between" && resolution.productIds.includes(product.productId) ? { values: resolution.values ?? [], unmatched: [] } : null;
  if (!mapped) return choicesFromWords(product, request.values);
  const sold = (text: string) => product.attributes.some((attribute) => attribute.values.some((value) => folded(value) === folded(text)));
  const unmatched = (mapped.unmatched ?? []).filter(({ text }) => !sold(text));
  const covered = new Set([...mapped.values.map(({ quote }) => folded(quote.text)), ...unmatched.map(({ text }) => folded(text))]);
  const rest = choicesFromWords(product, request.values.filter(({ valueWords }) => !covered.has(folded(valueWords.text))));
  return [...mapped.values.map(({ attribute, value }): AttributeChoice => ({ name: attribute, value })), ...unmatched.map(({ text }): AttributeChoice => ({ name: "", value: text })), ...rest];
}
const choicesFor = (request: ExtractedRequest, product: ProductForReading, env: Env): readonly AttributeChoice[] => valueChoices(request, product, resolutionOf(request, env));

/** Whether the choices of one request give two different values to one attribute: such a request is ambiguous and never resolves, because which value gets which unit is the buyer's to say. */
function hasConflict(choices: readonly AttributeChoice[]): boolean {
  const named = choices.filter(({ name }) => name !== "");
  return named.some((choice) => named.some((other) => folded(other.name) === folded(choice.name) && folded(other.value) !== folded(choice.value)));
}

/** The line «the only item» points to: the order's single line, or the line the model picked when the request's values fit that one line alone. A premise that does not hold finds nothing. */
function onlyItemOf(request: ExtractedRequest, env: Env): CheckItem | undefined {
  const { items } = env.snapshot;
  const { target } = request;
  if (target.kind !== "context") return undefined;
  const picked = itemOfRef(target.ref, env.snapshot);
  if (items.length === 1) return picked;
  if (request.values.length === 0) return undefined;
  const fitting = items.filter((line) => offersValues(line, (product) => choicesFor(request, product, env), env.snapshot));
  return fitting.length === 1 && fitting[0] === picked ? picked : undefined;
}

/** The order item a request points to: by reference, by the product it names, or the only item the order has. */
function findItem(request: ExtractedRequest, env: Env, /** A change of variant starts from any line of the product. */ anyVariant = false): FoundItem {
  const { items } = env.snapshot;
  const linesFor = (productIds: readonly ProductId[]) => (anyVariant
    ? items.filter((item) => item.productId !== null && productIds.includes(item.productId)) : linesOf(productIds, env.snapshot));
  const { target } = request;
  if (target.kind === "item" || (target.kind === "context" && target.basis === "only_item")) {
    const item = target.kind === "item" ? itemOfRef(target.ref, env.snapshot) : onlyItemOf(request, env);
    const named = target.kind === "item" && target.named !== null;
    if (item) return { kind: "found", item, named };
    return target.kind === "context" && items.length > 1 ? { kind: "many", productId: null, named } : { kind: "none", productId: null, named };
  }
  if (target.kind === "named") {
    const resolution = resolutionOf(request, env);
    const productId = resolution?.kind === "chosen" ? resolution.productId : null;
    const matching = productId ? linesFor([productId]) : [];
    const [only, ...more] = matching;
    if (only) return more.length === 0 ? { kind: "found", item: only, named: true } : { kind: "many", productId, named: true };
    // Between a few products: the order line of one of them, when exactly one line is among them.
    const among = resolution?.kind === "between" ? linesFor(resolution.productIds) : [];
    const [line, ...others] = among;
    if (line) return others.length === 0 ? { kind: "found", item: line, named: true } : { kind: "many", productId: null, named: true };
    return { kind: "none", productId, named: true };
  }
  if (target.kind === "pending" || target.kind === "photo_same_message" || target.kind === "product") return { kind: "none", productId: null, named: false };
  const [only, ...more] = items;
  if (only && more.length === 0) return { kind: "found", item: only, named: false };
  return more.length > 0 ? { kind: "many", productId: null, named: false } : { kind: "none", productId: null, named: false };
}

const variantTarget = (item: CheckItem): ItemTarget => ({ kind: "variant", variantId: item.variantId });
const named = (found: Extract<FoundItem, { kind: "found" }>): Named => (found.named ? "named" : "context");

/** An item the request could not be pointed at: unclear when the order has items to choose among, otherwise the reason the message has no target. */
function unfoundItem(said: Said, found: Exclude<FoundItem, { kind: "found" }>, env: Env, question: (items: readonly CheckItem[]) => SuggestedQuestion | null = () => null): CheckedAction {
  const { items } = env.snapshot;
  if (found.named) return checked(said, { kind: "change_unfound_item", target: { kind: "unclear", namedItem: true, namedProductId: found.productId } }, signalsOf(said, "named"), { urgent: { problem: "unclear_item", question: null } });
  return problem(said, { kind: "unclear_item", orderId: null, namedItem: false, namedProductId: null }, "unclear_item", items.length > 1 ? question(items) : null);
}

const productsOfPending = (pending: StoredChatPending): readonly ProductId[] => (pending.subject.kind === "variant" ? [pending.subject.productId] : pending.subject.candidates);

/** The single pending a named target points to: its product (the chosen one, or those it is between) is in exactly one pending and in no order line, which would keep the request. */
function namedPending(request: ExtractedRequest, env: Env): StoredChatPending | undefined {
  if (request.target.kind !== "named") return undefined;
  const resolution = resolutionOf(request, env);
  const ids = resolution?.kind === "chosen" ? [resolution.productId] : resolution?.kind === "between" ? resolution.productIds : [];
  if (linesOf(ids, env.snapshot).length > 0) return undefined;
  const matching = env.snapshot.pendings.filter((entry) => productsOfPending(entry.pending).some((id) => ids.includes(id)));
  const [only, ...more] = matching;
  return only && more.length === 0 ? only.pending : undefined;
}

/** The pending a request points to: by reference, by the product it names, or the only one there is when the photo just sent no longer counts. */
function pendingOfRequest(request: ExtractedRequest, env: Env): StoredChatPending | undefined {
  const { snapshot } = env;
  const { target } = request;
  if (target.kind === "pending") return snapshot.pendings.find((entry) => entry.ref === target.ref)?.pending;
  if (target.kind === "named") return namedPending(request, env);
  const [only, ...more] = snapshot.pendings;
  return target.kind === "photo_just_sent" && snapshot.photoJustSent === null && only && more.length === 0 ? only.pending : undefined;
}

const pendingTargetNamed = (request: ExtractedRequest): Named => (request.target.kind === "named" || (request.target.kind === "pending" && request.target.named !== null) ? "named" : "context");

function checkRemove(said: Said, env: Env): CheckedAction {
  const pending = said.request.target.kind === "pending" || said.request.target.kind === "named" ? pendingOfRequest(said.request, env) : undefined;
  const { quantity } = said.request;
  const pendingNamed = pendingTargetNamed(said.request);
  if (pending && quantity?.mode === "decrease") {
    if (!whole(quantity.value, 1)) return checked(said, invalid("quantity_not_whole"), signalsOf(said, pendingNamed), { urgent: { problem: "invalid_action", question: null } });
    return pendingQuantity(said, pending, quantity, pendingNamed);
  }
  if (pending) return checked(said, { kind: "decline_pending", pendingId: pending.id }, signalsOf(said, pendingNamed));
  const found = findItem(said.request, env);
  if (found.kind !== "found") {
    return unfoundItem(said, found, env, (items) => orNull(names(items), (products) => ({ language: env.snapshot.language, kind: "which_item_to_remove", products })));
  }
  const signals = signalsOf(said, named(found));
  if (quantity?.mode === "decrease") {
    if (!whole(quantity.value, 1)) return checked(said, invalid("quantity_not_whole"), signals, { urgent: { problem: "invalid_action", question: null } });
    return checked(said, { kind: "lower_quantity", target: variantTarget(found.item), quantity: quantity.value as PositiveInteger }, signals, { doubt: loweredDoubt(found.item, quantity.value) });
  }
  return checked(said, { kind: "remove", target: variantTarget(found.item), amount: "all" }, signals, { doubt: { kind: "removed", product: found.item.productName } });
}

const loweredDoubt = (item: CheckItem, by: number): DoubtReason =>
  item.quantity - by >= 1 ? { kind: "quantity_set", quantity: (item.quantity - by) as PositiveInteger } : { kind: "removed", product: item.productName };

function checkQuantity(said: Said, env: Env): CheckedAction {
  const { request } = said;
  const { quantity } = request;
  if (!quantity) return checked(said, invalid("quantity_not_whole"), signalsOf(said, "context"), { urgent: { problem: "invalid_action", question: null } });
  if (!whole(quantity.value, quantity.mode === "set" ? 0 : 1)) return checked(said, invalid("quantity_not_whole"), signalsOf(said, "context"), { urgent: { problem: "invalid_action", question: null } });
  const justSent = request.target.kind === "photo_just_sent" ? photoQuantity(said, env, quantity) : null;
  if (justSent) return justSent;
  const pending = pendingOfRequest(request, env);
  if (pending) return pendingQuantity(said, pending, quantity, pendingTargetNamed(request));
  const found = findItem(request, env);
  const unordered = found.kind === "none" && found.named && !(found.productId !== null && env.added.has(found.productId)) && quantity.mode !== "decrease" && quantity.value >= 1 && !env.unproven?.has(request.request) ? addUnordered(said, env, found.productId, quantity.value) : null;
  if (unordered) return unordered;
  if (found.kind !== "found") {
    if (found.kind === "none" && !found.named && env.snapshot.items.length === 0) return problem(said, { kind: "unnamed_add" }, "unnamed_add", { language: env.snapshot.language, kind: "another_of_which" });
    return unfoundItem(said, found, env);
  }
  const { item } = found;
  const target = variantTarget(item);
  const signals = signalsOf(said, named(found));
  const refusal = quantity.mode === "add" ? { kind: "increase_quantity" as const } : quantity.mode === "set" ? { kind: "set_quantity" as const, quantity: quantity.value } : null;
  if (refusal && refusesRaise(productOfItem(item, env.snapshot) ?? null, item, refusal)) {
    const product = productOfItem(item, env.snapshot)!;
    return checked(said, report({ kind: "product_not_available", productId: product.productId, reason: "hidden" }), signals, { urgent: { problem: "product_not_available", question: null } });
  }
  switch (quantity.mode) {
    case "set": return checked(said, { kind: "set_quantity", target, quantity: quantity.value }, signals, { doubt: quantity.value >= 1 ? { kind: "quantity_set", quantity: quantity.value as PositiveInteger } : { kind: "removed", product: item.productName } });
    case "add": return checked(said, { kind: "increase_quantity", target, quantity: quantity.value as PositiveInteger }, signals, { doubt: { kind: "added_by_reference", quantity: quantity.value as PositiveInteger, quote: null } });
    case "decrease": return checked(said, { kind: "lower_quantity", target, quantity: quantity.value as PositiveInteger }, signals, { doubt: loweredDoubt(item, quantity.value) });
  }
}

/** A quantity for a named product the order does not have and the message does not already add: it is added with that quantity, marked as read by reference. When the order already has lines the request kind contradicts the state, so it stays «Con duda». */
function addUnordered(said: Said, env: Env, productId: ProductId | null, quantity: number): CheckedAction | null {
  const product = productId ? env.snapshot.products.find((candidate) => candidate.productId === productId) : undefined;
  const resolution = resolutionOf(said.request, env);
  if (!product || resolution?.kind !== "chosen") return null;
  const choices = resolution.values.map((entry): AttributeChoice => ({ name: entry.attribute, value: entry.value }));
  return withProduct(said, env, product, choices, quantity, signalsOf(said, env.snapshot.items.length > 0 ? "context" : "named"), { kind: "added_by_reference", quantity: quantity as PositiveInteger, quote: null })[0] ?? null;
}

/** A quantity change on a pending: low risk, and never better than «Con duda» unless it is high certainty. */
function pendingQuantity(said: Said, pending: StoredChatPending, quantity: Pick<NonNullable<ExtractedRequest["quantity"]>, "value" | "mode">, targetNamed: Named, over: Partial<CertaintySignals> = {}): CheckedAction {
  const otherwise = report({ kind: "unclear_item", orderId: null, namedItem: false, namedProductId: null });
  const mode = quantity.mode === "add" ? "increase" : quantity.mode;
  const next = mode === "set" ? quantity.value : mode === "increase" ? pending.quantity + quantity.value : pending.quantity - quantity.value;
  const doubt: DoubtReason | null = next >= 1 ? { kind: "quantity_set", quantity: next as PositiveInteger } : null;
  return checked(said, { kind: "change_pending_quantity", pendingId: pending.id, mode, quantity: quantity.value, price: null, otherwise }, signalsOf(said, targetNamed, over), { doubt });
}

/** A quantity for what the photo just sent left: set wording counts as named, add and decrease wording stay context. Null when nothing is left or it is gone. */
function photoQuantity(said: Said, env: Env, quantity: Pick<NonNullable<ExtractedRequest["quantity"]>, "value" | "mode">): CheckedAction | null {
  const { photoJustSent: left, pendings, items } = env.snapshot;
  // Set wording is named only when the extraction itself said «photo just sent»; a target the code retargeted there stays context.
  const targetNamed = quantity.mode === "set" && !env.retargeted?.has(said.request.request) ? "photo_just_sent_set" : "context";
  const signals = signalsOf(said, targetNamed);
  if (left?.kind === "pending") {
    const pending = pendings.find((entry) => entry.pending.id === left.pendingId)?.pending;
    if (!pending) return null;
    return pendingQuantity(said, pending, quantity, targetNamed);
  }
  if (left?.kind === "item") {
    const item = items.find((line) => line.variantId === left.variantId);
    if (!item) return null;
    if (quantity.mode === "set") {
      return checked(said, { kind: "set_photo_item_quantity", orderId: left.orderId, variantId: left.variantId, expectedQuantity: left.quantity, quantity: quantity.value, otherwise: report({ kind: "unclear_item", orderId: null, namedItem: false, namedProductId: null }) }, signals,
        { doubt: quantity.value >= 1 ? { kind: "quantity_set", quantity: quantity.value as PositiveInteger } : { kind: "removed", product: item.productName } });
    }
    const target = variantTarget(item);
    return quantity.mode === "add"
      ? checked(said, { kind: "increase_quantity", target, quantity: quantity.value as PositiveInteger }, signals, { doubt: { kind: "added_by_reference", quantity: quantity.value as PositiveInteger, quote: null } })
      : checked(said, { kind: "lower_quantity", target, quantity: quantity.value as PositiveInteger }, signals, { doubt: loweredDoubt(item, quantity.value) });
  }
  return null;
}

function checkPrice(said: Said, env: Env): CheckedAction {
  const found = findItem(said.request, env);
  if (found.kind !== "found") return unfoundItem(said, found, env);
  const { price } = said.request;
  // The price of a line that is asked for in another currency is a request the chat never does (it cannot keep it): the seller is told instead of nothing happening.
  if (price?.currency === "other") return problem(said, { kind: "request_not_allowed", orderId: null }, "request_not_allowed", null, "named");
  const mentioned = price ? mentionedPriceOf(statedOf(price), found.item.quantity, found.item.unitPrice) : null;
  const doubt: DoubtReason | null = mentioned ? { kind: "price_noted", amount: mentioned.amount.amount, units: mentioned.units as PositiveInteger } : null;
  return checked(said, { kind: "set_mentioned_price", target: variantTarget(found.item), price: mentioned }, signalsOf(said, named(found)), { doubt });
}

// ---- variants ----

const productOfItem = (item: CheckItem, snapshot: CheckSnapshot): CheckProduct | undefined => snapshot.products.find((product) => product.productId === item.productId);
const offersValues = (item: CheckItem, choices: (product: CheckProduct) => readonly AttributeChoice[], snapshot: CheckSnapshot): boolean => {
  const product = productOfItem(item, snapshot);
  return product !== undefined && resolveVariant(product, item.variantAttributes, choices(product)).kind !== "not_offered";
};

/** Photo-then-variant guard: a text that only names a variant never changes an item the last photo is not about. */
const photoAllows = (item: CheckItem, lastPhoto: LastPhoto): boolean =>
  lastPhoto.kind === "none" || (lastPhoto.kind === "product" && lastPhoto.added && lastPhoto.productId === item.productId);

function checkVariant(said: Said, env: Env): CheckedAction {
  const { request } = said;
  const { snapshot } = env;
  const valueWord = request.values[0]?.valueWords.text ?? "";
  const choicesOf = (product: CheckProduct) => choicesFor(request, product, env);
  const attributeOf = (items: readonly CheckItem[]): string => {
    const product = items.map((item) => productOfItem(item, snapshot)).find((candidate) => candidate !== undefined);
    return (product ? choicesOf(product)[0]?.name : undefined) || request.values[0]?.attributeWords?.text || "";
  };
  const variantOnly = (items: readonly CheckItem[], kind: "variant_for_which" | "which_product_for_value"): CheckedAction => {
    const attribute = attributeOf(items);
    const question = (products: readonly string[]): SuggestedQuestion =>
      kind === "variant_for_which" ? { language: snapshot.language, kind, attribute, value: valueWord, products } : { language: snapshot.language, kind, value: valueWord, products };
    const asks = valueWord !== "" && (kind === "which_product_for_value" || attribute !== "");
    return problem(said, { kind: "variant_only" }, "variant_only", asks ? orNull(names(items), question) : null);
  };
  let found = findItem(request, env, true);
  if (found.kind === "many" && !found.named) {
    const fitting = snapshot.items.filter((item) => offersValues(item, choicesOf, snapshot));
    const [only, ...more] = fitting;
    if (only && more.length === 0) found = { kind: "found", item: only, named: false };
    else return variantOnly(fitting.length > 0 ? fitting : snapshot.items, "variant_for_which");
  }
  if (found.kind !== "found") return found.named ? unfoundItem(said, found, env) : variantOnly(snapshot.items, "which_product_for_value");
  const { item } = found;
  if (!found.named && !photoAllows(item, snapshot.lastPhoto)) return variantOnly([item], "which_product_for_value");
  const product = productOfItem(item, snapshot);
  if (!product) return problem(said, { kind: "unclear_item", orderId: null, namedItem: found.named, namedProductId: item.productId }, "unclear_item", null);
  if (!product.sellable) return problem(said, { kind: "product_not_available", productId: product.productId, reason: notAvailableReason(product) }, "product_not_available", null);
  const choices = choicesOf(product);
  if (hasConflict(choices)) return problem(said, { kind: "variant_only" }, "variant_only", null, named(found));
  const resolution = resolveVariant(product, item.variantAttributes, choices);
  const signals = signalsOf(said, named(found), { variantChangeVerb: request.changeVerb ? "present" : "absent" });
  if (resolution.kind !== "resolved") {
    const urgent = variantProblem(product, resolution.kind === "open" ? "variant_missing" : "variant_not_available", resolution.known, choices, snapshot.language);
    return checked(said, report({ kind: urgent.problem as "variant_missing" | "variant_not_available", productId: product.productId, identification: null }), signals, { urgent });
  }
  // A change aimed at a photo product never leaves a line of another variant than the one the photo shows.
  const photoVariant = item.productId === null ? null : photoVariantOf(item.productId, snapshot);
  if (photoVariant !== null && item.variantId !== photoVariant && resolution.item.variantId !== photoVariant) {
    return unfoundItem(said, { kind: "many", productId: item.productId, named: found.named }, env);
  }
  const to: ChangeVariantResolution = { kind: "resolved", item: resolution.item };
  const mentionedPrice = request.price ? mentionedPriceOf(statedOf(request.price), item.quantity, resolution.item.unitPrice) : null;
  return checked(said, { kind: "change_variant", target: variantTarget(item), to, mentionedPrice }, signals, { doubt: variantDoubt(item, resolution.item.variantAttributes) });
}

function variantDoubt(from: CheckItem, to: Readonly<Record<string, string>>): DoubtReason | null {
  const attribute = Object.keys(to).find((name) => to[name] !== from.variantAttributes[name]);
  return attribute === undefined ? null : { kind: "variant_changed", attribute, from: from.variantAttributes[attribute] ?? "", to: to[attribute] ?? "" };
}

/** The problem and question for a product whose variant is not complete or not sold. */
function variantProblem(product: CheckProduct, kind: "variant_missing" | "variant_not_available", known: Readonly<Record<string, string>>, choices: readonly AttributeChoice[], language: BuyerLanguage): Urgent {
  const open = openAttributes(product, known);
  if (kind === "variant_missing") {
    const [first] = open;
    return { problem: kind, question: first ? { language, kind: "which_variant", product: product.name, attribute: first.name, values: questionValues(first.values) } : null };
  }
  const offered = (choice: AttributeChoice) => product.attributes.some((attribute) => attribute.values.some((value) => normalizeValue(value) === normalizeValue(choice.value)));
  const asked = choices.find((choice) => !offered(choice))?.value ?? choices[0]?.value ?? "";
  const [only, ...more] = openAttributes(product, {});
  const question: SuggestedQuestion | null = asked !== "" && only && more.length === 0
    ? { language, kind: "variant_unavailable", product: product.name, asked, attribute: only.name, values: questionValues(only.values) } : null;
  return { problem: kind, question };
}

// ---- adds ----

/** The quantity an add states; one when it states none. Null when it is not a whole number from 1. */
const quantityOf = (request: ExtractedRequest): number | null => {
  const value = request.quantity?.value;
  return value === undefined ? 1 : whole(value, 1) ? value : null;
};

const shownVariantChoices = (product: CheckProduct): readonly AttributeChoice[] => {
  const variant = product.shownVariantId ? product.variants.find((candidate) => candidate.variantId === product.shownVariantId) : undefined;
  return Object.entries(variant?.variantAttributes ?? {}).map(([name, value]) => ({ name, value }));
};

function checkAdd(said: Said, env: Env): readonly CheckedAction[] {
  const { request } = said;
  const { snapshot } = env;
  const quantity = quantityOf(request);
  if (quantity === null) return [checked(said, invalid("quantity_not_whole"), signalsOf(said, "context"), { urgent: { problem: "invalid_action", question: null } })];
  const { target } = request;
  if (target.kind === "photo_same_message") return checkShown(said, env, quantity);
  if (target.kind === "named") return checkNamedAdd(said, env, quantity).map((added) => onExistingLine(said, added, snapshot));
  if (target.kind === "pending") return [addOnPending(said, env)];
  if (target.kind === "photo_just_sent") {
    const grown = photoQuantity(said, env, { value: quantity, mode: "add" });
    if (grown) return [grown];
    const pending = pendingOfRequest(request, env);
    if (pending) return [pendingQuantity(said, pending, { value: quantity, mode: "add" }, "context")];
  }
  return checkReferencedAdd(said, env, quantity, snapshot);
}

/**
 * An add that lands on a line the order already has is high risk: the buyer may mean «set» or «only the price» instead of «one more», so it needs the
 * confirming reading's agreement or stays «Con duda». A price with no quantity on such a line is the price of that line, not another unit.
 */
function onExistingLine(said: Said, add: CheckedAction, snapshot: CheckSnapshot): CheckedAction {
  const { action } = add;
  const line = action.kind === "add" ? snapshot.items.find((item) => item.variantId === action.item.variantId) : undefined;
  if (!line) return add;
  const { price, quantity } = said.request;
  const mentioned = quantity === null && price !== null ? mentionedPriceOf(statedOf(price), line.quantity, line.unitPrice) : null;
  if (!mentioned) return { ...add, risk: "high" };
  const doubt: DoubtReason = { kind: "price_noted", amount: mentioned.amount.amount, units: mentioned.units as PositiveInteger };
  return checked(said, { kind: "set_mentioned_price", target: variantTarget(line), price: mentioned }, add.signals, { doubt, risk: "high" });
}

/**
 * An add that points at a pending. Values complete it (with the units added to it when the request adds some); without values, stated units change its
 * quantity as the request words them (set or add) and no units at all just complete it. Always «Con duda» unless the target is named.
 */
function addOnPending(said: Said, env: Env): CheckedAction {
  const { request } = said;
  const { target, quantity } = request;
  const pending = target.kind === "pending" ? env.snapshot.pendings.find((entry) => entry.ref === target.ref)?.pending : undefined;
  if (!pending || target.kind !== "pending") return checked(said, invalid("unknown_reference"), signalsOf(said, "named"), { urgent: { problem: "invalid_action", question: null } });
  if (request.values.length > 0) {
    const grown = quantity?.mode === "add" ? { ...request, quantity: { ...quantity, value: pending.quantity + quantity.value, mode: "set" as const } } : request;
    return checkComplete({ ...said, request: grown }, env, target.named === null ? "context" : "named");
  }
  if (!quantity) return checkComplete(said, env);
  return pendingQuantity(said, pending, quantity, target.named !== null ? "named" : "context");
}

const unnamedAdd = (said: Said, language: BuyerLanguage): CheckedAction =>
  problem(said, { kind: "unnamed_add" }, "unnamed_add", { language, kind: "another_of_which" });

/** «otro igual»: the product the context points to, when it is a single one. A line of the order is raised only when the values the request states fit it. */
function checkReferencedAdd(said: Said, env: Env, quantity: number, snapshot: CheckSnapshot): readonly CheckedAction[] {
  const { target } = said.request;
  const signals = signalsOf(said, "context");
  const added: DoubtReason = { kind: "added_by_reference", quantity: quantity as PositiveInteger, quote: null };
  const raise = (item: CheckItem, over: CertaintySignals = signals) => {
    const product = productOfItem(item, snapshot);
    if (product?.hidden) return [checked(said, report({ kind: "product_not_available", productId: product.productId, reason: "hidden" }), over, { urgent: { problem: "product_not_available", question: null } })];
    return [checked(said, { kind: "increase_quantity", target: variantTarget(item), quantity: quantity as PositiveInteger }, over, { doubt: added })];
  };
  const fits = (item: CheckItem) => {
    const product = productOfItem(item, snapshot);
    if (!product) return true;
    const choices = choicesFor(said.request, product, env);
    return !choices.some(({ name }) => name === "") && !conflictsWithKnown(item.variantAttributes, choices);
  };
  let productIds: readonly ProductId[] = [];
  if (target.kind === "context" && target.basis === "mentioned_product") productIds = snapshot.contextProducts.get(target.ref as ContextMessageRef) ?? [];
  else if (target.kind === "context" && target.basis === "last_photo" && snapshot.lastPhoto.kind === "product") productIds = [snapshot.lastPhoto.productId];
  else if (target.kind === "item" || (target.kind === "context" && target.basis === "only_item")) {
    const item = target.kind === "item" ? itemOfRef(target.ref, snapshot) : onlyItemOf(said.request, env);
    if (item && fits(item)) return raise(item, signalsOf(said, target.kind === "item" && target.named ? "named" : "context"));
    if (item?.productId) productIds = [item.productId];
  }
  const [only, ...more] = [...new Set(productIds)];
  if (!only || more.length > 0) return [unnamedAdd(said, snapshot.language)];
  const inOrder = linesOf([only], snapshot);
  const [line, ...others] = inOrder;
  if (line && others.length === 0 && fits(line)) return raise(line);
  const product = snapshot.products.find((candidate) => candidate.productId === only);
  if (!product) return [unnamedAdd(said, snapshot.language)];
  return withProduct(said, env, product, choicesFor(said.request, product, env), quantity, signals, added);
}

function checkNamedAdd(said: Said, env: Env, quantity: number): readonly CheckedAction[] {
  const { snapshot } = env;
  const signals = signalsOf(said, "named");
  const resolution = resolutionOf(said.request, env);
  if (!resolution || resolution.kind === "none") {
    if (snapshot.messageKind === "photo_product") return [checked(said, invalid("not_the_shown_product"), signals, { urgent: { problem: "invalid_action", question: null } })];
    return [checked(said, unrecognized("text", quantity), signals, { urgent: { problem: "not_identified", question: null } })];
  }
  const added: DoubtReason = { kind: "added_by_reference", quantity: quantity as PositiveInteger, quote: null };
  if (resolution.kind === "between") {
    const among = linesOf(resolution.productIds, snapshot);
    const [line, ...others] = among;
    const ordered = line && others.length === 0 ? snapshot.products.find((candidate) => candidate.productId === line.productId) : undefined;
    // The one product of the order among those the words may mean: read as that one, still marked as read by reference.
    if (ordered) return withProduct(said, env, ordered, valueChoices(said.request, ordered, resolution), quantity, signalsOf(said, "named", { candidates: "several" }), added);
  }
  if (resolution.kind === "between") return [offered(said, resolution, quantity, snapshot)];
  const product = snapshot.products.find((candidate) => candidate.productId === resolution.productId);
  if (!product) return [checked(said, unrecognized("text", quantity), signals, { urgent: { problem: "not_identified", question: null } })];
  const choices = valueChoices(said.request, product, resolution);
  // A caption naming another product completes that product's pending; without one it adds nothing.
  if (snapshot.messageKind === "photo_product" && !product.shown && matchPendings(product, choices, snapshot).kind === "none") {
    return [checked(said, invalid("not_the_shown_product"), signals, { urgent: { problem: "invalid_action", question: null } })];
  }
  // Naming another product from a photo completes its pending or adds nothing: the pending being gone by the time it runs does not turn it into an add.
  return withProduct(said, env, product, choices, quantity, signals, added).map((action) =>
    snapshot.messageKind === "photo_product" && !product.shown && action.action.kind === "advance_pending"
      ? { ...action, action: { ...action.action, otherwise: invalid("not_the_shown_product") } }
      : action);
}

function checkShown(said: Said, env: Env, quantity: number): readonly CheckedAction[] {
  const shown = env.snapshot.products.filter((product) => product.shown);
  if (shown.length === 0) {
    return [checked(said, unrecognized("photo", quantity), signalsOf(said, "photo_same_message"), { urgent: { problem: "not_identified", question: null } })];
  }
  const added: DoubtReason = { kind: "added_by_reference", quantity: quantity as PositiveInteger, quote: null };
  const signals = signalsOf(said, env.contextual?.has(said.request.request) ? "context" : "photo_same_message");
  const held = new Set<ChatPendingId>();
  return shown.flatMap((product) => {
    const choices = choicesFor(said.request, product, env);
    // A photo of several candidates of a refused choice chooses nothing: the seller is told once.
    const matched = matchPendings(product, [...shownVariantChoices(product), ...choices], env.snapshot);
    if (matched.kind === "one" && photoOfRefused(matched.pending, product, [...shownProductIds(env.snapshot)], []) === "several") {
      if (held.has(matched.pending.id)) return [];
      held.add(matched.pending.id);
      return [problem(said, { kind: "variant_only" }, "variant_only", null)];
    }
    return withProduct(said, env, product, choices, quantity, signals, added, shownVariantChoices(product));
  });
}

/** A doubtful pending between products, with the question of which one. */
const offered = (said: Said, resolution: Extract<ProductResolution, { kind: "between" }>, quantity: number, snapshot: CheckSnapshot, fewest = 2): CheckedAction =>
  checked(said, doubtfulDraft(said.request, resolution, quantity, snapshot, fewest), signalsOf(said, "named", { candidates: "several" }),
    { doubt: { kind: "added_by_reference", quantity: quantity as PositiveInteger, quote: null }, urgent: { problem: "not_clear", question: whichProduct(resolution.productIds, snapshot) } });

const whichProduct = (productIds: readonly ProductId[], snapshot: CheckSnapshot): SuggestedQuestion | null => {
  const products = productIds.flatMap((productId) => snapshot.products.find((product) => product.productId === productId)?.name ?? []);
  const [only, ...more] = products;
  if (only === undefined || products.length > maxPendingCandidates) return null;
  return more.length === 0 ? { language: snapshot.language, kind: "want_product", product: only } : { language: snapshot.language, kind: "which_product", products };
};

/** Two to four candidates the resolution could not tell apart; only the values every candidate offers are kept. */
function doubtfulDraft(request: ExtractedRequest, resolution: Extract<ProductResolution, { kind: "between" }>, quantity: number, snapshot: CheckSnapshot, fewest: number): ResolvedChatAction {
  const products = resolution.productIds.flatMap((productId) => snapshot.products.find((product) => product.productId === productId) ?? []).slice(0, maxPendingCandidates);
  const [first] = products;
  if (!first || products.length < fewest) return unrecognized("text", quantity);
  const offered = (product: CheckProduct, choice: AttributeChoice) => product.attributes.find((attribute) => normalizeValue(attribute.name) === normalizeValue(choice.name))
    ?.values.find((value) => normalizeValue(value) === normalizeValue(choice.value));
  const known: Record<string, string> = {};
  for (const choice of valueChoices(request, first, resolution)) {
    const attribute = first.attributes.find((candidate) => normalizeValue(candidate.name) === normalizeValue(choice.name));
    const value = offered(first, choice);
    if (attribute && value !== undefined && products.every((product) => offered(product, choice) !== undefined)) known[attribute.name] = value;
  }
  const candidates = products.map((product) => product.productId) as unknown as readonly [ProductId, ...ProductId[]];
  const stated = request.price ? statedOf(request.price) : null;
  return { kind: "draft_pending", draft: { subject: { kind: "product", candidates }, known, quantity, price: stated ? pendingPriceOf(stated, quantity, first) : null, problem: "not_clear", identification: null } };
}

/** The actions for a product. Two values of one attribute in one request never resolve: the seller is asked, because the model gave no split into one request per value. */
function withProduct(said: Said, env: Env, product: CheckProduct, choices: readonly AttributeChoice[], quantity: number, signals: CertaintySignals, doubt: DoubtReason,
  base: readonly AttributeChoice[] = []): readonly CheckedAction[] {
  if (hasConflict(choices)) return [problem(said, { kind: "variant_only" }, "variant_only", null, signals.targetNamed)];
  return [withChoices(said, env, product, [...base, ...choices], quantity, signals, doubt)];
}

/** The action for a product: an item, a pending it advances, a new pending, or the reason it cannot be either. */
function withChoices(said: Said, env: Env, product: CheckProduct, choices: readonly AttributeChoice[], quantity: number, signals: CertaintySignals, doubt: DoubtReason): CheckedAction {
  const { request } = said;
  const stated = request.price ? statedOf(request.price) : null;
  if (!product.sellable) return checked(said, report({ kind: "product_not_available", productId: product.productId, reason: notAvailableReason(product) }), signals, { urgent: { problem: "product_not_available", question: null } });
  const identification = identificationOf(product);
  const resolution = resolveVariant(product, {}, choices);
  const fresh: ResolvedChatAction = resolution.kind === "resolved"
    ? { kind: "add", item: resolution.item, quantity: quantity as PositiveInteger, mentionedPrice: stated ? mentionedPriceOf(stated, quantity, resolution.item.unitPrice) : null, identification }
    : { kind: "draft_pending", draft: { subject: { kind: "variant", productId: product.productId }, known: resolution.known, quantity, price: stated ? pendingPriceOf(stated, quantity, product) : null,
      problem: resolution.kind === "open" ? "variant_missing" : "variant_not_available", identification } };
  const urgent = resolution.kind === "resolved" ? null : variantProblem(product, resolution.kind === "open" ? "variant_missing" : "variant_not_available", resolution.known, choices, env.snapshot.language);
  const matched = matchPendings(product, choices, env.snapshot);
  if (matched.kind === "several") return checked(said, report({ kind: "variant_for_several_pendings", ...describePendings(matched.pendings) }), signals, { urgent: { problem: "variant_for_several_pendings", question: null } });
  if (matched.kind === "none") return checked(said, fresh, signals, { doubt, urgent });
  const shared = (env.claims.get(matched.pending.id) ?? 0) > 1;
  const { pending } = matched;
  const photo = env.snapshot.messageKind === "photo_product" ? photoOfRefused(pending, product, [...shownProductIds(env.snapshot)], choices) : {};
  const advance: AdvanceRequest = { pendingId: pending.id, mode: shared ? "assign" : "total", product, productId: product.productId, identification, values: choices,
    quantity: shared ? quantity : request.quantity?.value ?? null, price: stated, ...(photo === "several" ? {} : photo),
    ...(pending.refusedOptions && namesProductIn(request, env) ? { namesProduct: true } : {}) };
  return checked(said, { kind: "advance_pending", request: advance, otherwise: fresh }, signals, { doubt, urgent });
}

type PendingMatch = Readonly<{ kind: "none" }> | Readonly<{ kind: "one"; pending: StoredChatPending }> | Readonly<{ kind: "several"; pendings: readonly StoredChatPending[] }>;

/** Pendings of a product: its variant pendings and the doubtful ones that list it. */
function matchPendings(product: CheckProduct, choices: readonly AttributeChoice[], snapshot: CheckSnapshot): PendingMatch {
  const mine = snapshot.pendings.map((entry) => entry.pending)
    .filter((pending) => (pending.subject.kind === "variant" ? pending.subject.productId === product.productId : pending.subject.candidates.includes(product.productId)));
  const [only, ...others] = mine;
  if (!only) return { kind: "none" };
  if (others.length === 0) return { kind: "one", pending: only };
  const fitting = mine.filter((pending) => !conflictsWithKnown(pending.known, choices));
  const [fit, ...moreFitting] = fitting;
  if (fit && moreFitting.length === 0) return { kind: "one", pending: fit };
  if (fit) return { kind: "several", pendings: fitting };
  return { kind: "one", pending: mine.reduce((latest, pending) => (pending.lastChangedAt.getTime() >= latest.lastChangedAt.getTime() ? pending : latest)) };
}

/** The pending a request claims, for the rule that requests sharing a pending assign one unit each. */
function claimedPending(request: ExtractedRequest, snapshot: CheckSnapshot): string | null {
  if (request.kind === "complete_pending" && request.target.kind === "pending") {
    const ref = request.target.ref;
    return snapshot.pendings.find((entry) => entry.ref === ref)?.pending.id ?? null;
  }
  return null;
}

// ---- pendings ----

/** The catalog products a pending stands for that the shop still lists. */
const productsOf = (pending: StoredChatPending, snapshot: CheckSnapshot): readonly CheckProduct[] =>
  snapshot.products.filter((product) => productsOfPending(pending).includes(product.productId));

/** Whether the catalog sells the values on a pending's product, on top of what the pending already knows. */
const acceptsValues = (pending: StoredChatPending, product: CheckProduct, choices: readonly AttributeChoice[]): boolean =>
  !conflictsWithKnown(pending.known, choices) && resolveVariant(product, pending.known, choices).kind !== "not_offered";

function checkComplete(said: Said, env: Env, targetNamed: Named = "named"): CheckedAction {
  const { request } = said;
  const { snapshot } = env;
  const signals = signalsOf(said, targetNamed);
  const target = request.target;
  const pending = target.kind === "pending" ? snapshot.pendings.find((entry) => entry.ref === target.ref)?.pending : undefined;
  if (!pending && target.kind === "pending" && snapshot.endedPendings?.includes(target.ref)) return problem(said, { kind: "variant_only" }, "variant_only", null, "named");
  if (!pending) return checked(said, invalid("unknown_reference"), signals, { urgent: { problem: "invalid_action", question: null } });
  if (!whole(request.quantity?.value, 1)) return checked(said, invalid("quantity_not_whole"), signals, { urgent: { problem: "invalid_action", question: null } });
  const { subject } = pending;
  const present = productsOf(pending, snapshot);
  const resolution = resolutionOf(request, env);
  // A doubtful pending is narrowed by the candidate the resolution chose, or by the only candidate that sells the values.
  // A choice with a refused value is only narrowed by a product the buyer named: a value never picks it for them.
  const chosen = resolution?.kind === "chosen" && (!pending.refusedOptions || present.length === 1 || namesProductIn(request, env))
    ? present.filter((candidate) => candidate.productId === resolution.productId) : [];
  const selling = present.filter((candidate) => acceptsValues(pending, candidate, choicesFor(request, candidate, env)));
  // A pending with a refused value is never narrowed by what it already knows: the product is named or the seller chooses.
  const byValues = !pending.refusedOptions && chosen.length !== 1 && request.values.length > 0 && selling.length === 1 && present.length > 1;
  const narrowed = chosen.length === 1 ? chosen : byValues ? selling : present;
  const [product, ...rest] = narrowed;
  if (rest.length > 0 && !pending.refusedOptions) return problem(said, { kind: "variant_only" }, "variant_only", null, "named");
  const competing = target.kind === "pending" && target.named === null && request.values.length > 0 ? snapshot.pendings.map((entry) => entry.pending).filter((other) => other.id !== pending.id
    && productsOf(other, snapshot).some((candidate) => acceptsValues(other, candidate, choicesFor(request, candidate, env)))) : [];
  // Several pendings take the values and the message does not say which (nor asks for each): the seller is asked.
  if (competing.length > 0 && product && acceptsValues(pending, product, choicesFor(request, product, env)) && [pending, ...competing].some((entry) => (env.claims.get(entry.id) ?? 0) === 0)) {
    return checked(said, report({ kind: "variant_for_several_pendings", ...describePendings([pending, ...competing]) }), signals, { urgent: { problem: "variant_for_several_pendings", question: null } });
  }
  const productId = product?.productId ?? (subject.kind === "variant" ? subject.productId : subject.candidates[0]);
  const soldByAll = ({ name, value }: AttributeChoice) => present.every((candidate) => candidate.attributes.some((attribute) =>
    normalizeValue(attribute.name) === normalizeValue(name) && attribute.values.some((offered) => normalizeValue(offered) === normalizeValue(value))));
  // A refused choice takes no value that would end the refusal, nor one that only some of its products sell: the buyer is picking, and the seller is told.
  if (rest.length > 0 && product && choicesFor(request, product, env).some((choice) => !soldByAll(choice)
    || pending.refusedOptions?.some((option) => option !== null && normalizeValue(option) === normalizeValue(choice.name)))) {
    return problem(said, { kind: "variant_only" }, "variant_only", null, "named");
  }
  // A choice between several products keeps only the values all of them sell.
  const values = !product ? [] : rest.length > 0 ? choicesFor(request, product, env).filter(soldByAll) : choicesFor(request, product, env);
  if (hasConflict(values)) return problem(said, { kind: "variant_only" }, "variant_only", null, "named");
  const shared = (env.claims.get(pending.id) ?? 0) > 1;
  const advance: AdvanceRequest = { pendingId: pending.id, mode: "assign", product: product ?? null, productId, identification: product ? identificationOf(product) : textIdentification(productId),
    values, quantity: shared ? request.quantity?.value ?? 1 : request.quantity?.value ?? null, price: request.price ? statedOf(request.price) : null,
    ...(pending.refusedOptions && namesProductIn(request, env) ? { namesProduct: true } : {}) };
  // The product was inferred from the values the buyer gave, not named: «Con duda».
  const doubt: DoubtReason | null = request.quantity ? { kind: "quantity_set", quantity: request.quantity.value as PositiveInteger }
    : byValues ? { kind: "added_by_reference", quantity: pending.quantity, quote: null } : null;
  const over: Partial<CertaintySignals> = byValues ? { candidates: "several" } : {};
  return checked(said, { kind: "advance_pending", request: advance, otherwise: report({ kind: "variant_only" }) }, signalsOf(said, targetNamed, over), { doubt });
}

/**
 * A decline that points at no pending by itself (a context or no target, a reference to a line, a name the resolution found no product for or left between several) is about what the chat
 * is waiting on or holds (a pending cited without a name included): the pending the photo just sent left, or the only pending that fits, ends «Con duda» (a cited pending only when it is that one); with several that fit, or a line it could mean, it is urgent `unclear_item`.
 * A decline ends in silence only when nothing could be meant: the chat has nothing to end, the name resolved to a product the chat neither waits on nor holds, or the pending already ended.
 */
function checkDecline(said: Said, env: Env): CheckedAction {
  const { target } = said.request;
  const { snapshot } = env;
  const { photoJustSent: left } = snapshot;
  const resolution = resolutionOf(said.request, env);
  const cited = target.kind === "pending" ? snapshot.pendings.find((entry) => entry.ref === target.ref)?.pending : undefined;
  // Only a pending the buyer named, a product the resolution found in one, or a photo the model itself aimed at is ended with certainty.
  const pending = target.kind === "pending" ? (target.named !== null ? cited : undefined)
    : target.kind === "named" ? namedPending(said.request, env)
    : target.kind === "photo_just_sent" && left?.kind === "pending" ? snapshot.pendings.find((entry) => entry.pending.id === left.pendingId)?.pending : undefined;
  if (pending) return checked(said, { kind: "decline_pending", pendingId: pending.id }, signalsOf(said, "named"));
  const nothing = (): CheckedAction => checked(said, report({ kind: "no_intent" }), signalsOf(said, "named"));
  const unclear = (): CheckedAction => problem(said, { kind: "unclear_item", orderId: null, namedItem: false, namedProductId: null }, "unclear_item", null);
  if (target.kind === "photo_same_message" || (target.kind === "pending" && snapshot.endedPendings?.includes(target.ref))) return nothing();
  const ids = resolution?.kind === "chosen" ? [resolution.productId] : resolution?.kind === "between" ? resolution.productIds : [];
  const named = target.kind === "named";
  const held = ids.length > 0 && snapshot.items.some((item) => item.productId !== null && ids.includes(item.productId));
  const fitting = snapshot.pendings.filter((entry) => !named || ids.length === 0 || productsOfPending(entry.pending).some((id) => ids.includes(id))).map((entry) => entry.pending);
  if (held) return unclear();
  if (fitting.length === 0) return (named && ids.length > 0) || snapshot.items.length === 0 ? nothing() : unclear();
  const photoPending = left?.kind === "pending" ? fitting.find((candidate) => candidate.id === left.pendingId) : undefined;
  const [only, ...more] = fitting;
  const aimed = photoPending ?? (more.length === 0 ? only : undefined);
  const [productId] = aimed ? productsOfPending(aimed) : [];
  const product = snapshot.products.find((candidate) => candidate.productId === productId);
  if (!aimed || !product || (cited && cited.id !== aimed.id)) return unclear();
  return checked(said, { kind: "decline_pending", pendingId: aimed.id }, signalsOf(said, "context"), { doubt: { kind: "removed", product: product.name } });
}
