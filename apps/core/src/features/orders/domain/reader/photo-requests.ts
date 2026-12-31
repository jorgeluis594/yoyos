import type { OfferedOption } from "@core/src/features/orders/domain/chat-message-outcome";
import type { RefusedOptions } from "@core/src/features/orders/domain/chat-pendings";
import { normalizeValue, type AttributeChoice } from "@core/src/features/orders/domain/pending-transitions";
import { allSoldAsWritten, assignAskedValues, CERTAIN, choosePhotoProduct, comparableValue, has, MATCH_MINIMUM, isOpen, nameHolds, soldAsWritten, valueState,
  type PhotoProductChoice, type PhotoValue, type RequestAbout, type SameModelProduct, type ValueAnswer } from "@core/src/features/orders/domain/reader/choose-photo-product";
import type { VerifiedRequest } from "@core/src/features/orders/domain/reader/quotes";
import type { ExtractedRequest, ExtractedValue, ProductRef, ProductResolution, RequestRef, ResolvedValue, UnmatchedValue } from "@core/src/features/orders/domain/reader/readings";
import type { AskedValue } from "@core/src/features/products/domain/photo-search";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";

/** What the checks know of the message's photo besides the products marked as shown. */
export type CheckPhoto = Readonly<{
  askedValues: readonly AskedValue[];
  sameModels: readonly Readonly<{ productId: ProductId; confidence: number; shows: readonly number[] }>[];
  /** The products the stages could point at by reference; `current` for those of this message's photo. */
  refs: ReadonlyMap<ProductRef, Readonly<{ productId: ProductId; current: boolean }>>;
  /** Every request the intent found was extracted or folded into one that was. */
  complete: boolean;
}>;

export type PhotoState = Readonly<{
  photo: CheckPhoto;
  products: readonly ProductForReading[];
  shownIds: readonly ProductId[];
  itemProducts: ReadonlyMap<string, ProductId | null>;
  pendingProducts: ReadonlyMap<string, readonly ProductId[]>;
}>;

/** How the product of a request was decided, for the log: the row of the table and the certainty of the product it went to. */
export type PhotoChoiceMade = Readonly<{ choice: PhotoProductChoice["kind"]; certainty: number | null }>;
export type PhotoDirective = Readonly<{ made?: PhotoChoiceMade }> & (
  /** The request is checked with `shown` as the photo's products and `resolution` as what its words mean. */
  | Readonly<{ kind: "choose"; entry: VerifiedRequest; shown: readonly ProductId[]; resolution: ProductResolution | null }>
  | Readonly<{ kind: "report"; entry: VerifiedRequest; problem: "not_identified" | "doubt" }>
  /** The seller chooses between these products. */
  | Readonly<{ kind: "offer"; entry: VerifiedRequest; productIds: readonly [ProductId, ...ProductId[]] }>
  /** The product has the option of a value, or has no option for it at all, and no other product answers: it waits for a value that is sold. */
  | Readonly<{ kind: "no_value"; entry: VerifiedRequest; productId: ProductId; known: readonly AttributeChoice[]; refused: RefusedOptions; offered: OfferedOption; asked: string }>
  /** No product of the model has the value: the seller sees which ones there are. `known` are the values every one of them offers. */
  | Readonly<{ kind: "no_product"; entry: VerifiedRequest; productIds: readonly [ProductId, ...ProductId[]]; known: readonly AttributeChoice[] }>
  | Readonly<{ kind: "withhold"; entry: VerifiedRequest }>);

export type PhotoReading = Readonly<{
  /** The requests with the values the checks gave them, and the one code adds when no request answers for a value. */
  requests: readonly VerifiedRequest[];
  directives: ReadonlyMap<RequestRef, PhotoDirective>;
  /** An asked value was lost that no request can take. */
  doubt: boolean;
}>;

const answerOf = (resolution: ProductResolution | undefined, productId: ProductId, text: string): ValueAnswer | undefined => {
  if (!resolution || resolution.kind === "none") return undefined;
  if (resolution.kind === "chosen" ? resolution.productId !== productId : !resolution.productIds.includes(productId)) return undefined;
  const words = comparableValue(text);
  const mapped = resolution.values?.find(({ quote }) => comparableValue(quote.text) === words);
  if (mapped) return { kind: "mapped", attribute: mapped.attribute, value: mapped.value };
  const unmatched = resolution.kind === "chosen" ? resolution.unmatched?.find((quote) => comparableValue(quote.text) === words) : undefined;
  return unmatched ? { kind: "unmatched", attribute: unmatched.attribute ?? null } : undefined;
};

const positionOf = (asked: readonly AskedValue[], text: string): number | null => {
  const words = comparableValue(text);
  const at = asked.findIndex(({ value }) => comparableValue(value) === words);
  return at < 0 ? null : at;
};

export type ResolvedReferences = Readonly<{
  requests: readonly VerifiedRequest[];
  resolutions: readonly ProductResolution[];
  /** Requests other than an add that point at a same-model product: nothing proves it is the one of the photo, so none may become an add. */
  unproven: ReadonlySet<RequestRef>;
}>;

/**
 * Turns every request that points at a product by its reference into what the checks already read: the photo itself, or the product named. It runs before
 * any check. An add that points at a same model, or at one of several shown products, keeps its reference: the photo's table decides it.
 */
export function resolveReferences(requests: readonly VerifiedRequest[], resolutions: readonly ProductResolution[],
  state: Pick<PhotoState, "photo" | "products" | "shownIds">): ResolvedReferences {
  const { photo, products, shownIds } = state;
  const named = new Map<RequestRef, ProductResolution>();
  const unproven = new Set<RequestRef>();
  const resolved = requests.map((entry): VerifiedRequest => {
    const { target, request, kind } = entry.request;
    if (target.kind !== "product") return entry;
    const found = photo.refs.get(target.ref);
    if (!found) return entry;
    const shown = found.current && shownIds.includes(found.productId);
    if (shown && shownIds.length === 1) return { ...entry, request: { ...entry.request, target: { kind: "photo_same_message" } } };
    if (found.current && kind === "add") return entry;
    if (found.current && !shown) unproven.add(request);
    const own = resolutions.find((resolution) => resolution.request === request);
    named.set(request, own?.kind === "chosen" && own.productId === found.productId ? own : { request, kind: "chosen", productId: found.productId, values: [], unmatched: [] });
    const name = products.find((product) => product.productId === found.productId)?.name ?? "";
    return { ...entry, request: { ...entry.request, target: { kind: "named", words: { source: "current", text: name } } } };
  });
  return { requests: resolved, resolutions: [...resolutions.filter(({ request }) => !named.has(request)), ...named.values()], unproven };
}

/** The values of a request that the shown product neither sells nor covers, comparable to one another. */
export function lackedValues(request: ExtractedRequest, shown: ProductForReading, asked: readonly AskedValue[], resolutions: readonly ProductResolution[]): readonly string[] {
  const resolutionOf = (ref: string) => resolutions.find((resolution) => resolution.request === ref);
  return request.values.map(({ valueWords }) => valueWords.text).filter((text) => {
    const position = positionOf(asked, text);
    const inPhoto = position === null ? "unknown" : asked[position]!.inPhoto;
    const answer = (position === null ? undefined : answerOf(resolutionOf(`V${position + 1}`), shown.productId, text)) ?? answerOf(resolutionOf(request.request), shown.productId, text);
    const { kind } = valueState(shown, text, inPhoto, answer);
    return kind !== "sold" && kind !== "covered";
  }).map(comparableValue);
}

/** Reads the asked values of the message's photo into its requests and says, per request about the photo, which product it is about. */
export function readPhotoRequests(requests: readonly VerifiedRequest[], resolutions: readonly ProductResolution[], state: PhotoState): PhotoReading {
  const { photo, shownIds } = state;
  const byRef = new Map(resolutions.map((resolution) => [resolution.request as string, resolution]));
  const productOf = (productId: ProductId) => state.products.find((product) => product.productId === productId) ?? null;
  const shown = shownIds.length === 1 ? productOf(shownIds[0]!) : null;
  const sameIds = photo.sameModels.map(({ productId }) => productId);
  const ofPhoto = new Set([...shownIds, ...sameIds]);
  const referencesPhoto = requests.some(({ request }) => request.target.kind === "product");
  if (photo.askedValues.length === 0 && sameIds.length === 0 && !referencesPhoto) return { requests, directives: new Map(), doubt: false };

  const answerFor = (resolution: ProductResolution | undefined, product: ProductForReading, text: string) => answerOf(resolution, product.productId, text);
  const valueOf = (text: string, own: ProductResolution | undefined): PhotoValue => {
    const position = positionOf(photo.askedValues, text);
    const inPhoto = position === null ? "unknown" : photo.askedValues[position]!.inPhoto;
    if (!shown) return { text, inPhoto, position, state: { kind: "unread" } };
    // An asked value is read from its own mention, whatever the request's mention said of the same words.
    const answer = (position === null ? undefined : answerFor(byRef.get(`V${position + 1}`), shown, text)) ?? answerFor(own, shown, text);
    const state = valueState(shown, text, inPhoto, answer);
    // Sold in two options by the photo's own product: it is on sale, so no other product says which one is meant.
    const option = state.kind === "foreign" && allSoldAsWritten(shown, text).length === 0 ? optionOnSameModels(text, position, shown) : null;
    return { text, inPhoto, position, state: option === null ? state : { kind: "missing", attribute: option } };
  };
  /**
   * The option of the shown product that a value answered without one belongs to: the only one in which the same-model products sell it, and a certain
   * one among them. A wrong option would let a later message complete the request with the value still unanswered, so any disagreement leaves none.
   */
  function optionOnSameModels(text: string, position: number | null, product: ProductForReading): string | null {
    const read = photo.sameModels.filter(({ confidence }) => confidence >= MATCH_MINIMUM).flatMap(({ productId, confidence }) => {
      const same = productOf(productId);
      if (!same) return [];
      const written = allSoldAsWritten(same, text);
      const answer = written.length > 0 || position === null ? undefined : answerFor(byRef.get(`V${position + 1}s`), same, text);
      return [{ certain: confidence >= CERTAIN, written, answer }];
    });
    // One that was not asked what the words mean may sell it in another option.
    if (read.some(({ answer }) => answer?.kind === "mapped") && read.some(({ written, answer }) => written.length === 0 && !answer)) return null;
    const sold = read.flatMap(({ certain, written, answer }) => {
      const options = written.length > 0 ? written : answer?.kind === "mapped" ? [answer] : [];
      return options.map(({ attribute }) => ({ option: normalizeValue(attribute), certain }));
    });
    if (new Set(sold.map(({ option }) => option)).size !== 1 || !sold.some(({ certain }) => certain)) return null;
    return product.attributes.find(({ name }) => normalizeValue(name) === sold[0]!.option)?.name ?? null;
  }
  const asked = photo.askedValues.map(({ value }) => valueOf(value, undefined));

  const nameOnlyValues = (request: ExtractedRequest): boolean => {
    if (request.target.kind !== "named") return false;
    const allowed = new Set([...request.values.map(({ valueWords }) => valueWords.text), ...photo.askedValues.map(({ value }) => value)].flatMap((text) => comparableValue(text).split(" ")));
    return comparableValue(request.target.words.text).split(" ").every((word) => allowed.has(word));
  };
  const among = (ids: readonly ProductId[]): RequestAbout => (ids.some((id) => ofPhoto.has(id)) ? "photo" : "other");
  const aboutOf = ({ request }: VerifiedRequest): RequestAbout => {
    const { target } = request;
    switch (target.kind) {
      case "item": { const id = state.itemProducts.get(target.ref); return id ? among([id]) : "other"; }
      case "pending": return among(state.pendingProducts.get(target.ref) ?? []);
      case "context": return target.basis === "only_item" ? among([state.itemProducts.get(target.ref) ?? ("" as ProductId)]) : "photo";
      case "named": {
        const resolution = byRef.get(request.request);
        if (resolution?.kind === "chosen") return among([resolution.productId]);
        if (resolution?.kind === "between") return resolution.productIds.every((id) => ofPhoto.has(id)) ? "photo" : "unknown";
        return nameOnlyValues(request) ? "photo" : "unknown";
      }
      default: return "photo";
    }
  };
  const about = new Map(requests.map((entry) => [entry.request.request, aboutOf(entry)]));
  const confirmed = new Set(requests.filter(({ request }) => request.values.some(({ valueWords }) => valueOf(valueWords.text, byRef.get(request.request)).state.kind === "sold"))
    .map(({ request }) => request.request));
  const assigned = assignAskedValues({ requests, about, values: asked, hasShown: shown !== null, complete: photo.complete, confirmed });

  const sameModelsFor = (): readonly SameModelProduct[] => photo.sameModels.flatMap((same) => {
    const product = productOf(same.productId);
    if (!product) return [];
    const lacks = photo.askedValues.flatMap(({ value }, index) => {
      const answer = answerFor(byRef.get(`V${index + 1}s`), product, value);
      return answer?.kind === "unmatched" && answer.attribute !== null ? [comparableValue(value)] : [];
    });
    return [{ product, confidence: same.confidence, shows: same.shows, lacks }];
  });
  const sameModels = sameModelsFor();

  /** What the request's words mean on the product it goes to: a value the product has only by its photo or name is not asked of its variants. */
  const meaningOn = (entry: VerifiedRequest, product: ProductForReading, values: readonly PhotoValue[], isShown: boolean) => {
    const { request } = entry;
    const own = isShown ? byRef.get(request.request) : resolutions.find((resolution) => resolution.request.startsWith(`${request.request}s`) && resolution.kind === "chosen" && resolution.productId === product.productId);
    const mapped: ResolvedValue[] = [];
    const unmatched: UnmatchedValue[] = [];
    const kept: ExtractedValue[] = [];
    // The values the photo contradicts are applied first, so that a missing one is not hidden behind another.
    const ordered = [...request.values].map((value, index) => ({ value, photo: values[index]! })).sort((one, other) => Number(other.photo.inPhoto === "no") - Number(one.photo.inPhoto === "no"));
    for (const { value, photo: read } of ordered) {
      const quote = value.valueWords;
      const written = soldAsWritten(product, quote.text);
      const answer = isShown ? (read.state.kind === "sold" ? read.state : undefined)
        : answerOf(own, product.productId, quote.text) ?? (read.position === null ? undefined : answerOf(byRef.get(`V${read.position + 1}s`), product.productId, quote.text));
      const sold = written ?? (answer && "value" in answer ? answer : null);
      if (sold) mapped.push({ attribute: sold.attribute, value: sold.value, quote });
      else if (isShown ? read.state.kind === "covered" : (read.position !== null && sameModels.some((same) => same.product.productId === product.productId && same.shows.includes(read.position!)))
        || nameHolds(product, quote.text)) continue;
      else unmatched.push(quote);
      kept.push(value);
    }
    const resolution: ProductResolution = { request: request.request, kind: "chosen", productId: product.productId, values: mapped, unmatched };
    return { entry: { ...entry, request: { ...request, target: { kind: "photo_same_message" as const }, values: kept } }, resolution };
  };

  const directiveOf = (entry: VerifiedRequest): PhotoDirective | null => {
    const { request } = entry;
    if (assigned.withheld.has(request.request)) return { kind: "withhold", entry };
    if (request.kind !== "add" || (about.get(request.request) ?? "photo") !== "photo") return null;
    const { target } = request;
    if (target.kind === "item" || target.kind === "pending" || target.kind === "photo_just_sent") return null;
    const own = byRef.get(request.request);
    const values = request.values.map(({ valueWords }) => valueOf(valueWords.text, own));
    const pointed = target.kind === "product" ? photo.refs.get(target.ref)?.productId
      : target.kind === "named" && own?.kind === "chosen" ? own.productId : undefined;
    const named = pointed !== undefined && !shownIds.includes(pointed) ? pointed : undefined;
    // One of several shown products: the photo's add limited to it, which keeps the variant the photo shows.
    if (target.kind === "product" && shownIds.length > 1 && pointed !== undefined && shownIds.includes(pointed)) {
      return { kind: "choose", entry: { ...entry, request: { ...request, target: { kind: "photo_same_message" } } }, shown: [pointed], resolution: own ?? null };
    }
    const report = (problem: "not_identified" | "doubt"): PhotoDirective => ({ kind: "report", entry, problem });
    const several = (productIds: readonly ProductId[]): PhotoDirective => {
      const [first, ...rest] = productIds;
      return first === undefined ? report("not_identified") : { kind: "offer", entry, productIds: [first, ...rest] };
    };
    if (named && values.length === 0) return several([...shownIds, named]);
    // A reference to a same-model product that lacks a value is between it and the photo's.
    const referenced = target.kind === "product" ? sameModels.find((same) => same.product.productId === named) : undefined;
    if (referenced && shown && !values.every((value) => has(referenced, value))) return several([shown.productId, referenced.product.productId]);
    const choice = choosePhotoProduct(shown, values, sameModels);
    const made = (productId: ProductId | null): PhotoChoiceMade => ({ choice: choice.kind, certainty: photo.sameModels.find((same) => same.productId === productId)?.confidence ?? null });
    const chosen = (product: ProductForReading, isShown: boolean): PhotoDirective => {
      const meaning = meaningOn(entry, product, values, isShown);
      return { kind: "choose", ...meaning, shown: [product.productId] };
    };
    const directive = directiveFor();
    return directive && { ...directive, made: made(choice.kind === "same_model" ? choice.productId : null) };
    function directiveFor(): PhotoDirective | null {
    switch (choice.kind) {
      case "photo_product": return shown && (values.length > 0 || target.kind === "product") ? chosen(shown, true) : null;
      case "same_model": { const product = productOf(choice.productId); return product ? chosen(product, false) : report("not_identified"); }
      case "unclear": return several(choice.productIds);
      case "no_value": return shown ? noValue(shown, choice) : report("not_identified");
      case "no_product": return { kind: "no_product", entry, productIds: choice.productIds, known: offeredByAll(choice.productIds) };
      case "not_identified": return shown ? null : report("not_identified");
      case "unread": return report("doubt");
    }
    }
    function noValue(product: ProductForReading, found: Extract<PhotoProductChoice, { kind: "no_value" }>): PhotoDirective {
      const lacked = values.filter((value) => isOpen(value, true)).map((value) => (value.state.kind === "missing" ? value.state.attribute : null));
      const [first = found.attribute, ...rest] = [...new Set(lacked)];
      return { kind: "no_value", entry, productId: product.productId, known: soldOn(), refused: [first, ...rest], offered: { attribute: found.attribute, values: found.offered }, asked: found.asked };
    }
    /** The values of the request that the photo's product sells. */
    function soldOn(): readonly AttributeChoice[] {
      return values.flatMap(({ state }) => (state.kind === "sold" ? [{ name: state.attribute, value: state.value }] : []));
    }
    /** The values every one of the products sells, as the first of them writes them. */
    function offeredByAll(productIds: readonly ProductId[]): readonly AttributeChoice[] {
      const found = productIds.flatMap((id) => productOf(id) ?? []);
      return values.flatMap(({ text, state }) => {
        const sold = found.map((product) => (product.productId === shown?.productId && state.kind === "sold" ? state : soldAsWritten(product, text)));
        const [first] = sold;
        return first && sold.every((one) => one !== null) ? [{ name: first.attribute, value: first.value }] : [];
      });
    }
  };
  const directives = new Map<RequestRef, PhotoDirective>();
  for (const entry of assigned.requests) {
    const directive = directiveOf(entry);
    if (directive) directives.set(entry.request.request, directive);
  }
  return { requests: assigned.requests, directives, doubt: assigned.doubt };
}

