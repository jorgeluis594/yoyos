import { z } from "zod";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { MatchConfidence } from "@core/src/features/products/domain/image-identification";

/** What is seen in a buyer's photo, cleaned: 1 to 300 characters, without words that hold a digit or an at sign. */
export type PhotoDescription = string & { readonly __brand: "PhotoDescription" };
export const MAX_DESCRIPTION_CHARS = 300;

/** A value of any option of the product that the caption asks for, in the buyer's words. `inPhoto`: the photo shows it (yes), contradicts it (no) or cannot tell it (unknown). */
export type AskedValue = Readonly<{ attribute: string; value: string; inPhoto: "yes" | "no" | "unknown" }>;
export const MAX_ASKED_VALUES = 6;
const MAX_VALUE_CHARS = 60;

export type PhotoSearchProduct = Readonly<{
  productId: ProductId;
  role: "shown" | "same_model";
  /** Null for a QR code. */
  confidence: MatchConfidence | null;
  /** Positions of the asked values its photo shows. */
  shows: readonly number[];
}>;
export const MAX_SEARCH_PRODUCTS = 6;
/** A candidate that is this probably the same model is kept, though only the minimum confidence adds it. */
export const SAME_MODEL_MIN_PROBABILITY = 0.5;

export type PhotoSearchResult = "found" | "between" | "several" | "not_found" | "not_product";

/** What the search of one photo answered: read by the order reading, and stored with the message. */
export type PhotoSearch = Readonly<{
  result: PhotoSearchResult;
  seen: PhotoDescription | null;
  askedValues: readonly AskedValue[];
  /** `not_found` may hold same models; for `between`, the doubtful ones are `same_model`. */
  products: readonly PhotoSearchProduct[];
  /** True only for a clear receipt, meme, document, map or chat capture. */
  otherMatter: boolean;
}>;

/** One line of the recent chat, as the locator reads it. */
export type RecentText = Readonly<{ from: "buyer" | "seller"; text: string }>;

export const emptyPhotoSearch = (result: PhotoSearchResult): PhotoSearch => ({ result, seen: null, askedValues: [], products: [], otherMatter: false });

/** A model's description as it is kept: one line, without phones, accounts, amounts or addresses. */
export function parsePhotoDescription(raw: string): PhotoDescription | null {
  const text = raw.split(/\s+/u).filter((word) => word && !/[\p{N}@]/u.test(word)).join(" ").slice(0, MAX_DESCRIPTION_CHARS).trim();
  return text ? text as PhotoDescription : null;
}

const comparableWords = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es").split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Only the values whose words are in the caption, so text written on the image cannot create one. */
export function verifyAskedValues(values: readonly AskedValue[], caption: string | null): readonly AskedValue[] {
  const said = ` ${comparableWords(caption ?? "").join(" ")} `;
  const verified = new Map<string, AskedValue>();
  for (const asked of values) {
    const words = comparableWords(asked.value).join(" ");
    const value = asked.value.replace(/\s+/gu, " ").trim();
    if (!words || value.length > MAX_VALUE_CHARS || !said.includes(` ${words} `) || verified.has(words)) continue;
    verified.set(words, { attribute: (parsePhotoDescription(asked.attribute) ?? "").slice(0, MAX_VALUE_CHARS), value, inPhoto: asked.inPhoto });
  }
  return [...verified.values()].slice(0, MAX_ASKED_VALUES);
}

const askedValueSchema = z.strictObject({ attribute: z.string().max(MAX_VALUE_CHARS), value: z.string().min(1).max(MAX_VALUE_CHARS), inPhoto: z.enum(["yes", "no", "unknown"]) });
const searchProductSchema = z.strictObject({
  productId: z.uuid(), role: z.enum(["shown", "same_model"]), confidence: z.number().min(0).max(1).nullable(),
  shows: z.array(z.number().int().min(0).max(MAX_ASKED_VALUES - 1)).max(MAX_ASKED_VALUES),
});

export const askedValuesSchema = z.array(askedValueSchema).max(MAX_ASKED_VALUES);
export const searchProductsSchema = z.array(searchProductSchema).max(MAX_SEARCH_PRODUCTS);

/** Applied to the stored row on write and on read. */
export const photoSearchSchema = z.strictObject({
  result: z.enum(["found", "between", "several", "not_found", "not_product"]),
  seen: z.string().min(1).max(MAX_DESCRIPTION_CHARS).nullable(),
  askedValues: askedValuesSchema,
  products: searchProductsSchema,
  otherMatter: z.boolean(),
});
