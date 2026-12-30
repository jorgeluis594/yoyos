import { normalizeValue } from "@core/src/features/orders/domain/pending-transitions";
import type { RequestRef } from "@core/src/features/orders/domain/reader/refs";
import type { ExtractedRequest, ExtractedValue } from "@core/src/features/orders/domain/reader/readings";
import type { VerifiedRequest } from "@core/src/features/orders/domain/reader/quotes";
import type { AskedValue } from "@core/src/features/products/domain/photo-search";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";

/** A same-model product is a match from here, and added without the seller only from `CERTAIN`. */
export const MATCH_MINIMUM = 0.5;
export const CERTAIN = 0.8;
const MAX_OFFERED_PRODUCTS = 4;

export type InPhoto = AskedValue["inPhoto"];

/** What the resolution answered for one value on one product; absent when its mention was left out, answered twice or the words were left out. */
export type ValueAnswer = Readonly<{ kind: "mapped"; attribute: string; value: string }> | Readonly<{ kind: "unmatched"; attribute: string | null }>;

export type ValueState =
  | Readonly<{ kind: "sold"; attribute: string; value: string }>
  | Readonly<{ kind: "missing"; attribute: string }>
  | Readonly<{ kind: "covered" | "foreign" | "unread" }>;

/** One value of a request, with its state on the shown product (`unread` without one). `position` is its place among the asked values. */
export type PhotoValue = Readonly<{ text: string; inPhoto: InPhoto; position: number | null; state: ValueState }>;

export type SameModelProduct = Readonly<{
  product: ProductForReading;
  confidence: number;
  /** Positions of the asked values its photo shows. */
  shows: readonly number[];
  /** Values its own mention said it has the option of, but not the value (`comparableValue` of each). */
  lacks: readonly string[];
}>;

export type PhotoProductChoice =
  | Readonly<{ kind: "photo_product" }>
  | Readonly<{ kind: "same_model"; productId: ProductId }>
  | Readonly<{ kind: "unclear"; productIds: readonly [ProductId, ...ProductId[]] }>
  | Readonly<{ kind: "no_value"; attribute: string; asked: string; offered: readonly [string, ...string[]] }>
  | Readonly<{ kind: "no_product"; productIds: readonly [ProductId, ...ProductId[]] }>
  | Readonly<{ kind: "not_identified" | "unread" }>;

/** Words without case or accents, numbers apart from letters («1L» is «1 L») and a decimal number as one word. */
const wordsOf = (text: string): readonly string[] => normalizeValue(text).match(/\p{N}+(?:[.,]\p{N}+)*|\p{L}+/gu)?.map((word) => word.replace(/,/gu, ".")) ?? [];
export const comparableValue = (text: string): string => wordsOf(text).join(" ");

const holds = (container: string, words: string): boolean => words !== "" && ` ${container} `.includes(` ${words} `);
export const nameHolds = (product: ProductForReading, text: string): boolean => holds(comparableValue(product.name), comparableValue(text));

type SoldValue = Readonly<{ attribute: string; value: string }>;

/** Every attribute with a catalog value equal to the words letter by letter. */
export function allSoldAsWritten(product: ProductForReading, text: string): readonly SoldValue[] {
  const words = comparableValue(text);
  return words === "" ? [] : product.attributes.flatMap((attribute) => {
    const value = attribute.values.find((candidate) => comparableValue(candidate) === words);
    return value === undefined ? [] : [{ attribute: attribute.name, value }];
  });
}

/** The one of them, when exactly one attribute has it. */
export function soldAsWritten(product: ProductForReading, text: string): SoldValue | null {
  const found = allSoldAsWritten(product, text);
  return found.length === 1 ? found[0]! : null;
}

/** The catalog, never a list of attribute names, decides the state of a value on a product. */
export function valueState(product: ProductForReading, text: string, inPhoto: InPhoto, answer: ValueAnswer | undefined): ValueState {
  const written = soldAsWritten(product, text);
  if (written) return { kind: "sold", ...written };
  if (!answer) return { kind: "unread" };
  if (answer.kind === "mapped") return { kind: "sold", attribute: answer.attribute, value: answer.value };
  if (answer.attribute !== null) return { kind: "missing", attribute: answer.attribute };
  return { kind: nameHolds(product, text) || inPhoto === "yes" ? "covered" : "foreign" };
}

export const isOpen = (value: PhotoValue, hasShown: boolean): boolean =>
  hasShown ? value.state.kind === "missing" || value.state.kind === "foreign" : value.inPhoto === "no";

const attributeOf = (state: ValueState): string | null => (state.kind === "sold" || state.kind === "missing" ? normalizeValue(state.attribute) : null);
const sameOption = (one: PhotoValue, other: PhotoValue): boolean => attributeOf(one.state) !== null && attributeOf(one.state) === attributeOf(other.state);
const twoOfOneOption = (values: readonly PhotoValue[]): boolean => values.some((value, index) => values.slice(index + 1).some((other) => sameOption(value, other)));

const sellsOrNames = (product: ProductForReading, text: string): boolean => {
  const words = comparableValue(text);
  return product.attributes.some((attribute) => attribute.values.some((value) => comparableValue(value) === words)) || nameHolds(product, text);
};

/** A same-model product has a value when its photo shows it or its variants or name say it, unless its own mention says it lacks it. */
export const has = (same: SameModelProduct, value: PhotoValue): boolean => !same.lacks.includes(comparableValue(value.text))
  && ((value.position !== null && same.shows.includes(value.position)) || sellsOrNames(same.product, value.text));

/** A measure is a number followed by at most one word: «500 ml», «1 L», «38». A form of writing, not a list of units. */
const isMeasure = (words: readonly string[]): boolean => words.length >= 1 && words.length <= 2 && /^\p{N}/u.test(words[0]!) && !/\p{N}/u.test(words[1] ?? "");

const optionsBut = (product: ProductForReading, left: string | null): string => JSON.stringify(product.attributes
  .filter((attribute) => normalizeValue(attribute.name) !== left)
  .map((attribute) => [normalizeValue(attribute.name), attribute.values.map(comparableValue).sort()])
  .sort());

/** The catalog proof that another product answers a value: the same name but for that measure, and the same options but for the one the value is missing from. */
export function differsOnlyInMeasure(shown: ProductForReading, other: ProductForReading, value: PhotoValue): boolean {
  const asked = wordsOf(value.text);
  if (!isMeasure(asked)) return false;
  const mine = wordsOf(shown.name);
  const theirs = wordsOf(other.name);
  const names = theirs.some((_, start) => theirs.slice(start, start + asked.length).join(" ") === asked.join(" ") && [1, 2].some((length) => {
    const replaced = mine.slice(start, start + length);
    return replaced.length === length && isMeasure(replaced) && replaced.join(" ") !== asked.join(" ")
      && mine.slice(0, start).join(" ") === theirs.slice(0, start).join(" ")
      && mine.slice(start + length).join(" ") === theirs.slice(start + asked.length).join(" ");
  }));
  const left = value.state.kind === "missing" ? normalizeValue(value.state.attribute) : null;
  return names && optionsBut(shown, left) === optionsBut(other, left);
}

const ids = <T>(list: readonly T[]): readonly [T, ...T[]] => list as readonly [T, ...T[]];

/** Which product a request about the photo is about. It runs per request; the first row of the design's table that holds decides. */
export function choosePhotoProduct(shown: ProductForReading | null, values: readonly PhotoValue[], sameModels: readonly SameModelProduct[]): PhotoProductChoice {
  if (values.length === 0) return { kind: shown ? "photo_product" : "not_identified" };
  if (twoOfOneOption(values) || (shown !== null && values.some((value) => value.state.kind === "unread"))) return { kind: "unread" };
  const open = values.filter((value) => isOpen(value, shown !== null));
  if (shown && open.length === 0) return { kind: "photo_product" };
  const contradicted = open.filter((value) => value.inPhoto === "no");
  const deciding = contradicted.length > 0 ? contradicted : open;
  const proven = (same: SameModelProduct): boolean => {
    if (deciding.every((value) => value.inPhoto === "no" && value.position !== null && same.shows.includes(value.position))) return true;
    const [only, ...more] = deciding;
    return shown !== null && only !== undefined && more.length === 0 && differsOnlyInMeasure(shown, same.product, only);
  };
  let matches = deciding.length === 0 ? [] : sameModels.filter((same) => same.confidence >= MATCH_MINIMUM && deciding.every((value) => has(same, value)));
  if (shown && matches.length > 1 && matches.every((same) => same.confidence >= CERTAIN)) {
    const whole = matches.filter((same) => values.every((value) => deciding.includes(value) || has(same, value)));
    if (whole.length > 0) matches = whole;
  }
  // A photo that cannot tell the value offers no other product without a proof.
  if (contradicted.length === 0 && !matches.some(proven)) matches = [];
  const [first, ...rest] = matches;
  if (first && rest.length === 0 && first.confidence >= CERTAIN && proven(first)) return { kind: "same_model", productId: first.product.productId };
  if (shown && first) return { kind: "unclear", productIds: ids(matches.slice(0, MAX_OFFERED_PRODUCTS).map((same) => same.product.productId)) };
  if (!shown) return { kind: "not_identified" };
  const certain = sameModels.filter((same) => same.confidence >= CERTAIN);
  for (const value of deciding) {
    if (value.state.kind !== "missing") continue;
    const attribute = value.state.attribute;
    const offered = shown.attributes.find((candidate) => normalizeValue(candidate.name) === normalizeValue(attribute));
    if (!offered || offered.values.length === 0) continue;
    if (offered.values.length >= 2 || value.inPhoto === "unknown" || certain.length === 0) return { kind: "no_value", attribute: offered.name, asked: value.text, offered: ids(offered.values) };
  }
  return { kind: "no_product", productIds: ids([shown.productId, ...certain.map((same) => same.product.productId)].slice(0, MAX_OFFERED_PRODUCTS)) };
}

// ---- which request carries each asked value ----

export type RequestAbout = "photo" | "other" | "unknown";

export type AssignmentInput = Readonly<{
  requests: readonly VerifiedRequest[];
  about: ReadonlyMap<RequestRef, RequestAbout>;
  /** The asked values with their state on the shown product, in the locator's order. */
  values: readonly PhotoValue[];
  hasShown: boolean;
  /** Every request the intent found was extracted or folded into one that was. */
  complete: boolean;
  /** The requests with at least one value of their own that the resolution confirms as an option of the product used. */
  confirmed: ReadonlySet<RequestRef>;
}>;

export type Assignment = Readonly<{
  /** The requests with the lost values assigned, and `R0` when code adds the request itself. */
  requests: readonly VerifiedRequest[];
  /** The requests that are not applied and report a doubt. */
  withheld: ReadonlySet<RequestRef>;
  /** A value was lost that no request can take: the message reports a doubt unless a request already reports a problem. */
  doubt: boolean;
}>;

const uncounted: ReadonlySet<ExtractedRequest["kind"]> = new Set(["ready", "payment_request"]);
const assignable: ReadonlySet<ExtractedRequest["kind"]> = new Set(["add", "complete_pending", "change_quantity", "change_variant"]);

const productWords = ({ target }: ExtractedRequest): string =>
  target.kind === "named" ? target.words.text : (target.kind === "item" || target.kind === "pending") && target.named ? target.named.text : "";

const carries = (request: ExtractedRequest, text: string): boolean => {
  const words = comparableValue(text);
  return request.values.some(({ valueWords }) => comparableValue(valueWords.text) === words) || holds(comparableValue(productWords(request)), words);
};

const needsAnswer = (value: PhotoValue, hasShown: boolean): boolean =>
  value.inPhoto === "no" || (value.inPhoto === "unknown" && (!hasShown || (value.state.kind !== "sold" && value.state.kind !== "covered")));

const asExtracted = (value: PhotoValue): ExtractedValue => ({ attributeWords: null, valueWords: { source: "current", text: value.text } });

/** Two foreign values cannot be told apart, so with a lost one they count as the same option. */
const clash = (values: readonly PhotoValue[], lost: readonly PhotoValue[]): boolean => twoOfOneOption(values)
  || (values.filter((value) => value.state.kind === "foreign").length > 1 && lost.some((value) => value.state.kind === "foreign"));

/** Gives every asked value that needs an answer to the request it belongs to, so that none is lost in silence. */
export function assignAskedValues(input: AssignmentInput): Assignment {
  const { requests, about, values, hasShown } = input;
  const counted = requests.filter((entry) => !uncounted.has(entry.request.kind));
  const needing = values.filter((value) => needsAnswer(value, hasShown));
  const lost = needing.filter((value) => !counted.some((entry) => carries(entry.request, value.text)));
  const withheld = new Set(counted.filter((entry) => about.get(entry.request.request) === "unknown" && needing.some((value) => carries(entry.request, value.text))).map((entry) => entry.request.request));
  let doubt = withheld.size > 0;
  const openValueOf = (entry: VerifiedRequest) => values.some((value) => isOpen(value, hasShown) && carries(entry.request, value.text));
  const photo = counted.filter((entry) => about.get(entry.request.request) === "photo");
  // An add without an open value beside a request that carries one may be the same request read twice.
  const carrying = photo.filter(openValueOf);
  for (const entry of photo) {
    const { kind, quantity, request } = entry.request;
    if (kind !== "add" || openValueOf(entry) || carrying.length === 0) continue;
    if (!quantity || carrying.some((other) => other.request.quantity?.quote.text === quantity.quote.text)) {
      withheld.add(request);
      doubt = true;
    }
  }
  if (lost.length === 0) return { requests, withheld, doubt };
  const [only, ...more] = counted;
  if (!only) {
    if (clash(values, lost)) return { requests, withheld, doubt: true };
    const added: VerifiedRequest = { complete: true, request: { request: "R0" as RequestRef, kind: "add", target: { kind: "photo_same_message" },
      values: values.filter((value) => value.inPhoto !== "yes").map(asExtracted), quantity: null, price: null, changeVerb: null } };
    return { requests: [...requests, added], withheld, doubt };
  }
  const takes = more.length === 0 && input.complete && about.get(only.request.request) === "photo" && assignable.has(only.request.kind)
    && !clash([...values.filter((value) => carries(only.request, value.text)), ...lost], lost);
  if (takes) {
    const filled: VerifiedRequest = { ...only, request: { ...only.request, values: [...only.request.values, ...lost.map(asExtracted)] } };
    return { requests: requests.map((entry) => (entry === only ? filled : entry)), withheld, doubt };
  }
  // «Uno negro M» says which unit it is by itself, so it is applied although another one was lost.
  const apart = ({ request }: VerifiedRequest) => request.kind === "add" && request.quantity !== null && input.confirmed.has(request.request);
  for (const entry of photo) if (!openValueOf(entry) && !apart(entry)) withheld.add(entry.request.request);
  return { requests, withheld, doubt: true };
}
