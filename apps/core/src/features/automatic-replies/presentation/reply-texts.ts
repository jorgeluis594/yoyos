import type { LinkPurpose, ReplyContent, ReplyLine, ReplyQuestion } from "@core/src/features/automatic-replies/domain/reply-content";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import { formatAmount } from "@core/src/shared/presentation/format-amount";

type Unavailable = ReplyContent["unavailable"][number];

const maxListedLines = 5;

/** «A», «A y B», «A, B y C». */
export const listOf = (items: readonly string[], conjunction: string) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} ${conjunction} ${items.at(-1)}`;

const named = (line: ReplyLine) => [line.product, ...line.values].join(" · ");
const counted = (line: ReplyLine) => `${line.quantity} × ${named(line)}`;

type Texts = Readonly<{
  and: string;
  or: (next: string) => string;
  complete: (lines: string, total: string, paid: string | null, invitation: string, link: string) => string;
  partlyPaid: (paid: string, balance: string) => string;
  paidInFull: string;
  invitations: Readonly<Record<LinkPurpose, string>>;
  moreLines: (count: number) => string;
  added: (lines: string) => string;
  changed: (lines: string) => string;
  removed: (lines: string) => string;
  noValue: (product: string, value: string) => string;
  noCombination: (product: string, values: string) => string;
  noPhotoModel: (value: string) => string;
  stillMissing: (products: string) => string;
  which: string;
  whichOption: (product: string, options: string) => string;
  weHave: (values: string) => string;
  whichProduct: (list: string) => string;
}>;

const texts: Readonly<Record<BuyerLanguage, Texts>> = {
  es: {
    and: "y",
    // «u» before a word that sounds with an o: «Polo u Oversize». The h of «Hoo…» sounds like a j: «Polo o Hoodie».
    or: (next) => /^(?:[oó]|h[oó](?!o))/i.test(next) ? "u" : "o",
    complete: (lines, total, paid, invitation, link) => `Tu pedido: ${lines}. Total: ${total}. ${paid ? `${paid} ` : ""}${invitation}: ${link}`,
    partlyPaid: (paid, balance) => `Ya pagaste ${paid}, te falta ${balance}.`,
    paidInFull: "Tu pedido ya está pagado.",
    invitations: { confirm: "Revísalo y confírmalo aquí", pay: "Paga aquí", see: "Míralo aquí" },
    moreLines: (count) => `y ${count} más`,
    added: (lines) => `Agregamos ${lines}.`,
    changed: (lines) => `Ahora tu pedido lleva ${lines}.`,
    removed: (lines) => `Quitamos ${lines}.`,
    noValue: (product, value) => `${product} no viene en ${value}.`,
    noCombination: (product, values) => `${product} no viene en esta combinación: ${values}.`,
    noPhotoModel: (value) => `No encontramos ese modelo en ${value}.`,
    stillMissing: (products) => `Para terminar tu pedido falta: ${products}.`,
    which: "cuál",
    whichOption: (product, options) => `${product}: ¿en qué ${options}?`,
    weHave: (values) => `Hay ${values}.`,
    whichProduct: (list) => `¿Cuál de estos quieres? ${list}`,
  },
  pt: {
    and: "e",
    or: () => "ou",
    complete: (lines, total, paid, invitation, link) => `Seu pedido: ${lines}. Total: ${total}. ${paid ? `${paid} ` : ""}${invitation}: ${link}`,
    partlyPaid: (paid, balance) => `Você já pagou ${paid}, faltam ${balance}.`,
    paidInFull: "Seu pedido já está pago.",
    invitations: { confirm: "Revise e confirme aqui", pay: "Pague aqui", see: "Veja aqui" },
    moreLines: (count) => `e mais ${count}`,
    added: (lines) => `Adicionamos ${lines}.`,
    changed: (lines) => `Agora seu pedido tem ${lines}.`,
    removed: (lines) => `Tiramos ${lines}.`,
    noValue: (product, value) => `${product} não vem em ${value}.`,
    noCombination: (product, values) => `${product} não vem nesta combinação: ${values}.`,
    noPhotoModel: (value) => `Não encontramos esse modelo em ${value}.`,
    stillMissing: (products) => `Para terminar seu pedido falta: ${products}.`,
    which: "qual",
    whichOption: (product, options) => `${product}: qual ${options}?`,
    weHave: (values) => `Temos ${values}.`,
    whichProduct: (list) => `Qual destes você quer? ${list}`,
  },
};

function questionText(question: ReplyQuestion, text: Texts, language: BuyerLanguage): string {
  if (question.kind === "which_product") return text.whichProduct(question.products.map(({ name }, index) => `${index + 1}. ${name}`).join(" "));
  const option = (name: string) => name.toLocaleLowerCase(language);
  const asked = text.whichOption(question.product, listOf(question.options.map(({ name }) => option(name)), text.and));
  const listed = question.options.filter(({ values }) => values.length > 0);
  // Several options name theirs before the values, so each value is read with its own.
  const offers = listed.map(({ name, values }) => question.options.length === 1 ? text.weHave(listOf(values, text.and)) : `${name}: ${listOf(values, text.and)}.`);
  return [asked, ...offers].join(" ");
}

const missingText = (entry: ReplyContent["stillMissing"][number], language: BuyerLanguage) => "candidates" in entry
  ? `${listOf(entry.candidates, texts[language].or(entry.candidates.at(-1) ?? ""))} (${texts[language].which})`
  : `${entry.product} (${listOf(entry.options.map((name) => name.toLocaleLowerCase(language)), texts[language].and)})`;

/** The question about a product, and what is still missing of the others, as every message of Yoyos says them. */
export const pendingSentences = (question: ReplyQuestion | null, stillMissing: ReplyContent["stillMissing"], language: BuyerLanguage): readonly string[] => [
  ...(stillMissing.length > 0 ? [texts[language].stillMissing(stillMissing.map((entry) => missingText(entry, language)).join("; "))] : []),
  ...(question ? [questionText(question, texts[language], language)] : []),
];

export const countedLine = (line: ReplyLine) => counted(line);

function unavailableText(choice: Unavailable, text: Texts): string {
  if (choice.kind === "photo_model") return text.noPhotoModel(choice.value);
  const product = choice.product ?? "";
  return choice.kind === "value" ? text.noValue(product, choice.value) : text.noCombination(product, choice.values.map(({ value }) => value).join(" · "));
}

/**
 * The reply without AI: a sentence of each situation, in the order of the product document, with the question or the list last. Never cut;
 * product, option and value names stay as the store wrote them.
 */
export function fixedReplyText(content: ReplyContent, language: BuyerLanguage = content.language): string {
  const text = texts[language];
  if (content.complete) {
    const { lines, total, link, payment, linkPurpose } = content.complete;
    const paid = !payment ? null : payment.balance.amount > 0 ? text.partlyPaid(formatAmount(payment.paid), formatAmount(payment.balance)) : text.paidInFull;
    const listed = lines.slice(0, maxListedLines).map(counted).join(", ");
    const rest = lines.length - maxListedLines;
    return text.complete(rest > 0 ? `${listed} ${text.moreLines(rest)}` : listed, formatAmount(total), paid, text.invitations[linkPurpose], link);
  }
  const changes = (["added", "changed", "removed"] as const).map((kind) => {
    const lines = content.changes.filter((line) => line.kind === kind);
    return lines.length === 0 ? null : text[kind](lines.map(kind === "removed" ? named : counted).join(", "));
  });
  return [
    ...changes,
    ...content.unavailable.map((choice) => unavailableText(choice, text)),
    ...pendingSentences(content.question, content.stillMissing, language),
  ].flatMap((sentence) => sentence ?? []).join(" ");
}
