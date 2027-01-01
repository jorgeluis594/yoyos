import { foldedText } from "@shared/comparable-text";
import { internationalPhonePattern, savedPhoneForForm } from "@shared/phone";
import { billingDocumentNumberValid } from "@shared/orders-billing";
import { normalizeDocumentNumber } from "@shared/customer-identity";
import { maxCustomerNameLength, type BuyerName, type PhoneNumber } from "@core/src/features/orders/domain/checkout";

export type TakenMethod = "home" | "agency" | "store";

/** What a model copied from the buyer, before code checks it. */
export type TakenWords = Readonly<{
  buyerName: string | null; recipientName: string | null; recipientPhone: string | null; phone: string | null; document: string | null;
  address: string | null; district: string | null; province: string | null; agency: string | null; method: TakenMethod | null; methodWords: string | null;
}>;

/** The words code accepted and parsed: the shape an order taking keeps, without the list choice. */
export type ReadTakenData = Readonly<{
  buyerName: BuyerName | null;
  phone: PhoneNumber | null;
  recipient: Readonly<{ name: string | null; phone: PhoneNumber | null }> | null;
  document: string | null;
  method: TakenMethod | null;
  place: Readonly<{ district: string; province: string | null }> | null;
  address: string | null;
  agencyWords: string | null;
}>;

/** The fields a reading found, named without their words: what a trace keeps of them. */
export const takenFieldNames = ["buyer_name", "recipient_name", "recipient_phone", "phone", "document", "address", "district", "province", "agency", "method"] as const;
export type TakenField = (typeof takenFieldNames)[number];

const wordsOf: Readonly<Record<TakenField, (words: TakenWords) => string | null>> = {
  buyer_name: (words) => words.buyerName, recipient_name: (words) => words.recipientName, recipient_phone: (words) => words.recipientPhone,
  phone: (words) => words.phone, document: (words) => words.document, address: (words) => words.address, district: (words) => words.district,
  province: (words) => words.province, agency: (words) => words.agency, method: (words) => words.methodWords,
};

export const takenFieldsOf = (words: TakenWords): readonly TakenField[] =>
  takenFieldNames.filter((field) => (field === "method" ? words.method !== null : Boolean(wordsOf[field](words)?.trim())));

/** Every word returned as data, accepted or not: none of it is kept in a trace or a masked text. */
export const takenWordsOf = (words: TakenWords): readonly string[] =>
  takenFieldNames.flatMap((field) => wordsOf[field](words)?.trim() || []);

/** The stage inputs show a line break as «⏎», so a model copies that mark where the buyer wrote several lines: both count as one space. */
const oneLine = (text: string) => text.replace(/[\s⏎]+/g, " ").trim();
const comparable = (text: string) => oneLine(foldedText(text));

function phoneOf(value: string): PhoneNumber | null {
  const compact = value.replace(/[\s().-]/g, "");
  if (!/^\+?\d{6,15}$/.test(compact)) return null;
  const phone = savedPhoneForForm(compact);
  return internationalPhonePattern.test(phone) ? phone as PhoneNumber : null;
}

function documentOf(value: string): string | null {
  const number = normalizeDocumentNumber(value);
  return (["national_id", "foreign_id", "passport"] as const).some((type) => billingDocumentNumberValid(type, number)) ? number : null;
}

function nameOf(value: string): string | null {
  const name = value.trim();
  return name.length <= maxCustomerNameLength && /\p{L}/u.test(name) ? name : null;
}

/** Keeps a value only when its words are in a message of the buyer, and parses phone and document as the checkout does. */
export function takenDataOf(words: TakenWords, buyerTexts: readonly string[]): ReadTakenData {
  const texts = buyerTexts.map(comparable);
  const said = (value: string | null): string | null => {
    const wanted = value === null ? "" : comparable(value);
    return wanted && texts.some((text) => text.includes(wanted)) ? oneLine(value!) : null;
  };
  const parsed = <T>(value: string | null, parse: (value: string) => T | null): T | null => (value === null ? null : parse(value));
  const district = said(words.district);
  const recipientName = parsed(said(words.recipientName), nameOf);
  const recipientPhone = parsed(said(words.recipientPhone), phoneOf);
  return {
    buyerName: parsed(said(words.buyerName), nameOf) as BuyerName | null,
    phone: parsed(said(words.phone), phoneOf),
    recipient: recipientName || recipientPhone ? { name: recipientName, phone: recipientPhone } : null,
    document: parsed(said(words.document), documentOf),
    method: said(words.methodWords) ? words.method : null,
    place: district ? { district, province: said(words.province) } : null,
    address: said(words.address),
    agencyWords: said(words.agency),
  };
}
