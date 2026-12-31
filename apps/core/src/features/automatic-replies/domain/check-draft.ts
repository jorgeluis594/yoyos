import { foldedText } from "@shared/comparable-text";
import { err, ok } from "@shared/functional";
import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { ReplyContent, ReplyQuestion } from "@core/src/features/automatic-replies/domain/reply-content";

export const sentenceKinds = ["greeting", "change", "unavailable", "still_missing", "question", "list", "total", "link", "closing"] as const;
export type SentenceKind = (typeof sentenceKinds)[number];

/** One sentence of the AI's text with what it is about, which is what lets core give each quantity its line. */
export type DraftSentence = Readonly<{
  about: SentenceKind;
  /** Position in the content's list of that kind; null for the ones that have none. */
  position: number | null;
  text: string;
}>;

export type CheckFailure = Readonly<{
  code: "WRONG_ELEMENTS" | "WRONG_MARK" | "WRONG_CHANGE" | "WRONG_UNAVAILABLE" | "WRONG_STILL_MISSING" | "WRONG_QUESTION" | "WRONG_LIST"
    | "WRONG_NUMBER" | "WRONG_COURTESY" | "FOREIGN_NAME" | "FOREIGN_DATA" | "TOO_LONG";
  message: string;
}>;

export const totalMark = "{{total}}";
export const linkMark = "{{link}}";
export const maxReplyLength = 600;
/** The link mark ends its sentence, apart from what is before it: text stuck to the link would break it. */
const endsWithLinkMark = /(?:^|\s)\{\{link\}\}$/u;
const maxCourtesyLength = 80;

export const joinedCombination = (values: readonly string[]) => values.join(" · ");

/** Spanish and Portuguese, without accents. «un», «una», «um» and «uma» are apart: they are also articles. */
const numberWords = new Set(("cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte " +
  "veintiuno veintiun veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve treinta cuarenta cincuenta sesenta setenta ochenta noventa " +
  "cien ciento doscientos trescientos cuatrocientos quinientos seiscientos setecientos ochocientos novecientos mil millon millones docena docenas " +
  "dois duas quatro sete oito nove dez doze treze quatorze dezesseis dezasseis dezessete dezoito dezenove vinte trinta quarenta cinquenta sessenta oitenta " +
  "cem cento duzentos trezentos quatrocentos quinhentos seiscentos setecentos oitocentos novecentos milhao milhoes duzia duzias").split(" "));
const oneArticles = new Set(["un", "una", "um", "uma"]);
const currencyWords = /(?<![\p{L}\p{N}])(sol|soles|real|reales|reais|peso|pesos|dolar|dolares|dollars?|lucas|pen|usd|brl|cop|ars|clp)(?![\p{L}\p{N}])/u;
const moneyWords = /(?<![\p{L}\p{N}])(total|precios?|precos?|cuesta|cuestan|custa|custam|pago|pagos|pagar|gratis|descuentos?|descontos?|oferta|rebaja)(?![\p{L}\p{N}])/u;
const currencySymbol = /[$€£¥₡₲₱]|(?<![\p{L}\p{N}])s\//u;
/** A phone is a number, and every number a sentence may not say is rejected by its element. */
const contactData = /https?:|www\.|@|[\p{L}\p{N}-]\.(com|pe|lat|co|net|org|br|ar|cl|io|me|ly|shop|store|app|link|site|online|xyz)(?![\p{L}\p{N}])/u;

const folded = (text: string) => foldedText(text).replace(/\s+/g, " ").trim();
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * The edges of a whole word. A letter joined by an apostrophe is part of it: the «m» of «I'm» is not the size M. A longer name is one
 * beside an apostrophe too: «d'Oversize» names «Oversize».
 */
const plainStart = "(?<![\\p{L}\\p{N}])";
const plainEnd = "(?![\\p{L}\\p{N}])";
const wordStart = "(?<![\\p{L}\\p{N}]|\\p{L}['’])";
const wordEnd = "(?![\\p{L}\\p{N}]|['’]\\p{L})";
/** The names as whole words, the longest first, so that a name inside a longer one is not found apart. */
function namesPattern(names: readonly string[]): RegExp | null {
  const alternatives = [...new Set(names.map(folded).filter(Boolean))].sort((a, b) => b.length - a.length)
    .map((name) => (name.length === 1 ? `${wordStart}${escaped(name)}${wordEnd}` : `${plainStart}${escaped(name)}${plainEnd}`));
  return alternatives.length ? new RegExp(alternatives.join("|"), "gu") : null;
}
const has = (text: string, name: string) => namesPattern([name])?.test(text) ?? false;

/** What a sentence about something still missing has to name. */
const missingNames = (missing: ReplyContent["stillMissing"][number]): readonly string[] => "candidates" in missing ? missing.candidates : [missing.product, ...missing.options];

/** Every product and value name the content knows. */
function contentNames(content: ReplyContent): string[] {
  const lines = [...content.changes, ...(content.complete?.lines ?? [])];
  const question = content.question;
  return [
    ...lines.flatMap(({ product, values }) => [product, ...values]),
    ...content.unavailable.flatMap((choice) => [
      choice.product ?? "",
      ...(choice.kind === "combination" ? choice.values.map(({ value }) => value) : [choice.value]),
    ]),
    ...content.stillMissing.flatMap((missing) => "candidates" in missing ? missing.candidates : [missing.product]),
    ...(question?.kind === "options" ? [question.product, ...question.options.flatMap(({ values }) => values)] : []),
    ...(question?.kind === "which_product" ? question.products.map(({ name }) => name) : []),
  ].filter(Boolean);
}

/** The names a sentence may say: those of the element it is about. */
function ownNames(sentence: DraftSentence, content: ReplyContent): readonly string[] {
  const position = sentence.position ?? -1;
  const question = content.question;
  if (sentence.about === "change") {
    const line = content.changes[position];
    return line ? [line.product, ...line.values] : [];
  }
  if (sentence.about === "unavailable") {
    const choice = content.unavailable[position];
    if (!choice) return [];
    return [choice.product ?? "", ...(choice.kind === "combination" ? choice.values.map(({ value }) => value) : [choice.value])];
  }
  if (sentence.about === "still_missing") {
    const missing = content.stillMissing[position];
    return missing ? missingNames(missing) : [];
  }
  if (sentence.about === "question" && question?.kind === "options")
    return [question.product, ...question.options.flatMap(({ name, values }) => [name, ...values])];
  if (sentence.about === "list" && question?.kind === "which_product") return question.products.map(({ name }) => name);
  return [];
}

const unmarked = (text: string) => text.replaceAll(totalMark, " ").replaceAll(linkMark, " ");

/**
 * The folded sentence with the names it may say taken out, so that what is left is the AI's own words. Every known name is matched at once,
 * the longest first: «Polo básico oversize» of the catalog is never read as the «Polo básico» the sentence may say.
 */
function ownWordsOf(sentence: DraftSentence, content: ReplyContent, catalogTerms: readonly string[]): string {
  const text = folded(unmarked(sentence.text));
  const own = new Set(ownNames(sentence, content).map(folded));
  const every = namesPattern([...own, ...contentNames(content), ...catalogTerms]);
  return every ? text.replace(every, (name) => (own.has(name) ? " " : name)) : text;
}

/** What the caller searches in the catalog: every sentence whole, so that a longer name that starts like one of the content is found. */
export function draftText(draft: readonly DraftSentence[]): string {
  return draft.map((sentence) => unmarked(sentence.text)).join(" ").replace(/\s+/g, " ").trim();
}

/** The numbers a sentence was given to say, which a numeric value of the catalog («2») does not turn into a foreign one. */
function ownNumbers(sentence: DraftSentence, content: ReplyContent): string[] {
  const { question } = content;
  if (sentence.about === "change") return [String(content.changes[sentence.position ?? -1]?.quantity ?? "")];
  if (sentence.about === "question" && question?.kind === "options") return [String(question.quantity)];
  if (sentence.about === "list" && question?.kind === "which_product") return question.products.map((_, index) => String(index + 1));
  return [];
}

const failure = (code: CheckFailure["code"], message: string): Result<never, CheckFailure> => err({ code, message });

/** Each element of the content has exactly one sentence and no sentence is about anything else. Greeting and closing are optional. */
function hasExactElements(draft: readonly DraftSentence[], content: ReplyContent): boolean {
  const positioned = { change: content.changes.length, unavailable: content.unavailable.length, still_missing: content.stillMissing.length } as const;
  const single = {
    question: content.question?.kind === "options" ? 1 : 0,
    list: content.question?.kind === "which_product" ? 1 : 0,
    total: content.complete ? 1 : 0,
    link: content.complete ? 1 : 0,
  } as const;
  const count = (about: SentenceKind) => draft.filter((sentence) => sentence.about === about).length;
  return Object.entries(positioned).every(([about, length]) => {
    const positions = draft.filter((sentence) => sentence.about === about).map(({ position }) => position);
    return positions.length === length && Array.from({ length }, (_, index) => index).every((index) => positions.includes(index));
  })
    && Object.entries(single).every(([about, expected]) => count(about as SentenceKind) === expected)
    && count("greeting") <= 1 && count("closing") <= 1
    && draft.every(({ about, position }) => about in positioned || position === null);
}

const digitsOf = (text: string) => [...text.matchAll(/\d+/g)].map(([digits]) => Number(digits));
const wordsOf = (text: string): readonly string[] => text.match(/\p{L}+/gu) ?? [];

/** The quantity is said in digits, or with an article when it is one, and no other number is. */
function saysQuantity(words: string, quantity: number): boolean {
  const digits = digitsOf(words);
  const hasArticle = wordsOf(words).some((word) => oneArticles.has(word));
  if (wordsOf(words).some((word) => numberWords.has(word) && !(quantity === 1 && word === "uno"))) return false;
  if (quantity === 1) return digits.every((value) => value === 1) && (digits.length > 0 || hasArticle || wordsOf(words).includes("uno"));
  return !hasArticle && digits.length > 0 && digits.every((value) => value === quantity);
}

/** No number at all, apart from the digits the sentence is allowed; articles are not numbers here. */
const saysNoOtherNumber = (words: string, allowed: readonly number[]) =>
  digitsOf(words).every((value) => allowed.includes(value)) && !wordsOf(words).some((word) => numberWords.has(word));

/**
 * The values offered, written as one list that ends its clause, so none can be added to it. Any one word joins the last two, so the list
 * reads right in every language.
 */
function offersExactly(text: string, values: readonly string[]): boolean {
  const names = values.map((value) => escaped(folded(value)));
  const list = names.length === 1 ? names[0]! : `${names.slice(0, -1).join("\\s?,\\s?")},? \\p{L}+ ${names.at(-1)}`;
  return new RegExp(`${wordStart}(?<!, )${list}(?=\\s?(?:[.?!;)]|,\\s?¿|$))`, "u").test(text);
}

/**
 * A missing combination is said with its values together, «Blanco · M», and none of them again apart, so that a text never denies one of
 * them alone. The words around them are free.
 */
function deniesCombination(text: string, product: string, values: readonly string[]): boolean {
  const together = namesPattern([joinedCombination(values)]);
  if (!together || !has(text, product) || !has(text, joinedCombination(values))) return false;
  const apart = text.replace(together, " ").replace(namesPattern([product])!, " ");
  return !values.some((value) => has(apart, value));
}

function asksExactly(text: string, question: Extract<ReplyQuestion, { kind: "options" }>): boolean {
  return has(text, question.product)
    && question.options.every(({ name, values }) => has(text, name) && (values.length === 0 || offersExactly(text, values)));
}

/** Each product after its number, in the order Yoyos keeps them. */
function listsInOrder(text: string, names: readonly string[]): boolean {
  let from = 0;
  return names.every((name, index) => {
    const entry = new RegExp(`${wordStart}${index + 1}\\s?[.):-]?\\s?${escaped(folded(name))}${wordEnd}`, "u").exec(text.slice(from));
    if (!entry) return false;
    from += entry.index + entry[0].length;
    return true;
  });
}

function checkElement(sentence: DraftSentence, content: ReplyContent): Result<true, CheckFailure> {
  const text = folded(sentence.text);
  const words = ownWordsOf(sentence, content, []);
  const position = sentence.position ?? -1;
  const question = content.question;
  switch (sentence.about) {
    case "change": {
      const line = content.changes[position]!;
      return [line.product, ...line.values].every((name) => has(text, name)) && saysQuantity(words, line.quantity) ? ok(true)
        : failure("WRONG_CHANGE", "A change does not say its product, variant and quantity");
    }
    case "unavailable": {
      const choice = content.unavailable[position]!;
      if (!saysNoOtherNumber(words, [])) return failure("WRONG_NUMBER", "A sentence has a number of its own");
      if (choice.kind === "combination")
        return deniesCombination(text, choice.product ?? "", choice.values.map(({ value }) => value)) ? ok(true)
          : failure("WRONG_UNAVAILABLE", "A missing combination is not said with its values together");
      return has(text, choice.value) && (!choice.product || has(text, choice.product)) ? ok(true)
        : failure("WRONG_UNAVAILABLE", "What does not exist is not said");
    }
    case "still_missing": {
      const missing = content.stillMissing[position]!;
      if (!saysNoOtherNumber(words, [])) return failure("WRONG_NUMBER", "A sentence has a number of its own");
      return missingNames(missing).every((name) => has(text, name)) ? ok(true)
        : failure("WRONG_STILL_MISSING", "What is still missing is not named");
    }
    case "question":
      if (question?.kind !== "options") return failure("WRONG_QUESTION", "There is no question");
      if (!saysNoOtherNumber(words, [question.quantity])) return failure("WRONG_NUMBER", "A sentence has a number of its own");
      return asksExactly(text, question) ? ok(true) : failure("WRONG_QUESTION", "The question does not offer exactly its values");
    case "list": {
      if (question?.kind !== "which_product") return failure("WRONG_LIST", "There is no list");
      const names = question.products.map(({ name }) => name);
      const numbers = digitsOf(words);
      return saysNoOtherNumber(words, names.map((_, index) => index + 1)) && numbers.length === names.length && listsInOrder(text, names)
        ? ok(true) : failure("WRONG_LIST", "The list is not numbered in order");
    }
    case "total":
      return sentence.text.trim() === totalMark ? ok(true) : failure("WRONG_MARK", "The total is not only its mark");
    case "link":
      if (sentence.text.split(linkMark).length !== 2 || !endsWithLinkMark.test(sentence.text.trim()))
        return failure("WRONG_MARK", "The link sentence does not end with its mark, once");
      return saysNoOtherNumber(words, []) ? ok(true) : failure("WRONG_NUMBER", "A sentence has a number of its own");
    case "greeting":
    case "closing":
      return sentence.text.trim().length <= maxCourtesyLength && saysNoOtherNumber(words, []) && !moneyWords.test(words) ? ok(true)
        : failure("WRONG_COURTESY", "A greeting or closing is long or says an amount");
  }
}

/** No amount, address, mark out of place or name of another product or value. */
function checkForeign(sentence: DraftSentence, content: ReplyContent, catalogTerms: readonly string[]): Result<true, CheckFailure> {
  const bare = folded(sentence.about === "total" || sentence.about === "link" ? unmarked(sentence.text) : sentence.text);
  if (bare.includes("{{") || bare.includes("}}")) return failure("WRONG_MARK", "A mark is out of place");
  const words = ownWordsOf(sentence, content, catalogTerms);
  if (currencySymbol.test(bare) || currencyWords.test(words) || contactData.test(words)) return failure("FOREIGN_DATA", "A sentence has an amount or contact data");
  const own = new Set([...ownNames(sentence, content).map(folded), ...ownNumbers(sentence, content)]);
  const foreign = [...contentNames(content), ...catalogTerms].filter((name) => !own.has(folded(name)));
  // Looked for in the words left, so a name inside one the sentence may say does not count.
  return namesPattern(foreign)?.test(words) ? failure("FOREIGN_NAME", "A sentence names another product or value") : ok(true);
}

/**
 * The AI's text against what had to be said. It passes with the total and the link put by core; any doubt fails, and the fixed text goes
 * out. `catalogTerms` are the product names and variant values of the store's catalog found in `draftText`. `formatAmount` writes the total as
 * the fixed text does. A promise in words is not detected.
 */
export function checkDraft(draft: readonly DraftSentence[], content: ReplyContent, catalogTerms: readonly string[],
  formatAmount: (amount: Money) => string): Result<string, CheckFailure> {
  if (!hasExactElements(draft, content) || draft.length === 0) return failure("WRONG_ELEMENTS", "The sentences are not those of the content");
  for (const sentence of draft) {
    const foreign = checkForeign(sentence, content, catalogTerms);
    if (!foreign.success) return foreign;
    const element = checkElement(sentence, content);
    if (!element.success) return element;
  }
  const complete = content.complete;
  const text = draft.map((sentence) => {
    if (sentence.about === "total") return `Total: ${formatAmount(complete!.total)}.`;
    if (sentence.about === "link") return sentence.text.trim().replace(linkMark, () => complete!.link);
    return sentence.text.trim();
  }).join(" ");
  return text.length <= maxReplyLength ? ok(text) : failure("TOO_LONG", "The reply is too long");
}
