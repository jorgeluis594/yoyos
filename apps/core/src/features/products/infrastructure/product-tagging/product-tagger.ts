import sharp from "sharp";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ImageBytes } from "@core/src/features/products/domain/image-identification";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";
import type { TaxonomyAttribute, TaxonomyOption } from "@core/src/features/products/domain/product-tags";
import type { TaggerError, TaggingSubject } from "@core/src/features/products/application/tag-product";
import { priceOf } from "@core/src/shared/infrastructure/model-prices";

// Provider-neutral part of the tagger: what is asked and how an answer is read. Every provider adapter shares it so their tags stay comparable.
export const OTHER_CHOICE = "other";
export const NO_VALUE = "none";
const MAX_SIDE = 1024;

export type TaggerPromptPart = Readonly<{ kind: "text"; text: string }> | Readonly<{ kind: "image"; image: ImageBytes }>;
/** `questions` are the closed lists the model answers from; the name of each is the key of its answer. */
export type TaggerQuestion = Readonly<{ name: string; instructions: string; choices: readonly Readonly<{ value: string; description: string }>[] }>;
export type TaggerPrompt = Readonly<{ parts: readonly TaggerPromptPart[]; questions: readonly TaggerQuestion[] }>;

export const levelInstructions = "Pick the category that best describes the product a shop sells, from the closed list. "
  + `The product is the item in the photos named by the text. Answer "${OTHER_CHOICE}" only when no category of the list fits it.`;
const valueInstructions = (attribute: string) => `Which value of "${attribute}" does the product have? Answer "${NO_VALUE}" when the photos and the name do not show it.`;

async function resize(image: ImageBytes): Promise<ImageBytes> {
  const bytes = await sharp(image.bytes, { limitInputPixels: 24_000_000 }).rotate()
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  return { bytes: new Uint8Array(bytes), contentType: "image/jpeg" };
}

async function subjectParts(subject: TaggingSubject): Promise<Result<readonly TaggerPromptPart[], TaggerError>> {
  try {
    const photos = await Promise.all(subject.photos.map(resize));
    return ok([{ kind: "text", text: `Product name: ${subject.name}` }, ...photos.map((image): TaggerPromptPart => ({ kind: "image", image }))]);
  } catch {
    return err({ code: "INVALID_TAGGER_RESPONSE", call: null, message: "Unable to prepare images" });
  }
}

/** One question whose choices are the offered categories (with their path) and `other`. */
export async function buildLevelPrompt(subject: TaggingSubject, options: readonly TaxonomyOption[]): Promise<Result<TaggerPrompt, TaggerError>> {
  if (!options.length) return err({ code: "INVALID_TAGGER_RESPONSE", call: null, message: "No options to choose from" });
  const parts = await subjectParts(subject);
  if (!parts.success) return parts;
  return ok({ parts: parts.data, questions: [{ name: "category", instructions: levelInstructions,
    choices: [...options.map(({ id, label }) => ({ value: id, description: label })), { value: OTHER_CHOICE, description: "None of these categories" }] }] });
}

/** One question per attribute of the category, each with its values and `none`. */
export async function buildValuesPrompt(subject: TaggingSubject, category: TaxonomyOption, attributes: readonly TaxonomyAttribute[]): Promise<Result<TaggerPrompt, TaggerError>> {
  if (!attributes.length) return err({ code: "INVALID_TAGGER_RESPONSE", call: null, message: "No attributes to choose from" });
  const parts = await subjectParts(subject);
  if (!parts.success) return parts;
  return ok({ parts: [...parts.data, { kind: "text", text: `Category: ${category.label}` }], questions: attributes.map((attribute) => ({
    name: attribute.id, instructions: valueInstructions(attribute.label),
    choices: [...attribute.values.map(({ id, label }) => ({ value: id, description: label })), { value: NO_VALUE, description: "Not shown or not applicable" }],
  })) });
}

type Answers = ReadonlyMap<string, string>;

/** The answer of the level question, only if it is one of the offered ids or `other`. */
export function parseLevelAnswers(answers: Answers, options: readonly TaxonomyOption[]): string | null {
  const choice = answers.get("category");
  return choice !== undefined && (choice === OTHER_CHOICE || options.some(({ id }) => id === choice)) ? choice : null;
}

/** One value per attribute, from the attribute's own values; every attribute must be answered with an offered value or `none`. */
export function parseValueAnswers(answers: Answers, attributes: readonly TaxonomyAttribute[]): readonly Readonly<{ attributeId: string; valueIds: readonly string[] }>[] | null {
  const values: { attributeId: string; valueIds: string[] }[] = [];
  for (const attribute of attributes) {
    const choice = answers.get(attribute.id);
    if (choice === undefined) return null;
    if (choice === NO_VALUE) continue;
    if (!attribute.values.some(({ id }) => id === choice)) return null;
    values.push({ attributeId: attribute.id, valueIds: [choice] });
  }
  return values;
}

/** Cost of the usage in US dollars, or null when the model is unpriced or the provider reported no usage. */
export function costOf(model: string, usage: ModelCallSummary["usage"]): number | null {
  const price = priceOf(model);
  return price && usage ? (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1_000_000 : null;
}

export const toDataUrl = (image: ImageBytes) => `data:${image.contentType};base64,${Buffer.from(image.bytes).toString("base64")}`;
