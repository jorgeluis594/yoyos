import sharp from "sharp";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChooseProduct, ChooserDetail } from "@core/src/features/products/application/identify-products-in-image";
import { parseMatchConfidence, type ImageBytes, type VisualChoice } from "@core/src/features/products/domain/image-identification";

// Shared by every provider so their choices and confidences stay comparable.
export type ChooserInput = Parameters<ChooseProduct>[0];
export type ChooserError = Readonly<{ code: "PRODUCT_MATCHER_UNAVAILABLE" | "INVALID_MATCHER_RESPONSE"; message: string }>;
export type PromptPart = Readonly<{ kind: "text"; text: string }> | Readonly<{ kind: "image"; image: ImageBytes }>;
export type ChooserPrompt = Readonly<{ instructions: string; labels: readonly string[]; parts: readonly PromptPart[] }>;

export const NONE = "none";
export const MAX_CANDIDATES = 26;
const MAX_SIDE = 1024;

export const SHOWS_PRODUCT = "shows_product";
// The answer gates every visual match, so it names what a buyer's product photo can look like as well as what is not one.
export const showsProductInstructions = "The first image's main subject is an item a shop could sell, such as clothing, footwear or an accessory: "
  + "photographed alone, worn (often without the face), held, on a screen, in a screenshot of a social media post, or dark, blurry or cropped. "
  + "False when its main subject is a person's face (a selfie or portrait, whatever they wear), a building, house, street or place, "
  + "a payment or transfer, a chat, a map, a receipt, a document or a meme.";

// A match is added to the order without review, so the chooser must see the candidate's own design, not only its colour or kind.
export const chooserInstructions = "Choose the candidate that is the exact same product as the customer image. "
  + "Same type, colour or material is not enough: the visible design (pattern, print, knit, logo, cut, shape) must agree, with nothing visible contradicting the candidate. "
  + "Details hidden by wear, a hand, darkness, size or a screenshot do not count against it. "
  + `Answer "${NONE}" if the design differs. Confidence is high when the design clearly agrees, lower when only type or colour does.`;

export const detailInstructions: Readonly<Record<ChooserDetail["kind"], string>> = {
  post_photo: "The customer image is a screenshot; the photo inside it follows it, before the candidates. Compare that photo with the candidates.",
  brightened: "The customer image is dark or washed out; a brightened copy follows it, before the candidates. Use both to see the product; the copy's colours may be shifted.",
};
const detailTitles: Readonly<Record<ChooserDetail["kind"], string>> = { post_photo: "Photo inside the customer image:", brightened: "Brightened copy of the customer image:" };

export const labelFor = (index: number) => String.fromCharCode(65 + index);

async function resize(image: ImageBytes): Promise<ImageBytes> {
  const bytes = await sharp(image.bytes, { limitInputPixels: 24_000_000 }).rotate()
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  return { bytes: new Uint8Array(bytes), contentType: "image/jpeg" };
}

/** Labels candidates A, B, … in order; product names are never sent. */
export async function buildChooserPrompt(input: ChooserInput): Promise<Result<ChooserPrompt, ChooserError>> {
  if (!input.candidates.length || input.candidates.length > MAX_CANDIDATES) return err({ code: "INVALID_MATCHER_RESPONSE", message: "Unsupported number of candidates" });
  let images: ImageBytes[];
  try { images = await Promise.all([input.query, ...input.detail ? [input.detail.image] : [], ...input.candidates.map(({ image }) => image)].map(resize)); }
  catch { return err({ code: "INVALID_MATCHER_RESPONSE", message: "Unable to prepare images" }); }
  const [query, ...rest] = images as [ImageBytes, ...ImageBytes[]];
  const detail = input.detail ? rest.shift()! : null;
  const candidates = rest;
  const labels = candidates.map((_, index) => labelFor(index));
  return ok({ instructions: input.detail ? `${chooserInstructions} ${detailInstructions[input.detail.kind]}` : chooserInstructions, labels, parts: [
    { kind: "text", text: "Customer image:" }, { kind: "image", image: query },
    ...input.detail && detail ? [{ kind: "text", text: detailTitles[input.detail.kind] }, { kind: "image", image: detail }] satisfies PromptPart[] : [],
    ...candidates.flatMap((image, index): PromptPart[] => [{ kind: "text", text: `Candidate ${labels[index]}:` }, { kind: "image", image }]),
  ] });
}

export function chooserOutputSchema(labels: readonly string[]) {
  return z.strictObject({ choice: z.union([z.enum(labels as [string, ...string[]]), z.literal(NONE)]), confidence: z.number().min(0).max(1), showsProduct: z.number().min(0).max(1) });
}

/** Maps the provider's structured output back to a product of the candidates. */
export function parseChooserOutput(output: unknown, input: ChooserInput, labels: readonly string[]): Result<VisualChoice, ChooserError> {
  const parsed = chooserOutputSchema(labels).safeParse(output);
  if (!parsed.success) return err({ code: "INVALID_MATCHER_RESPONSE", message: "Unexpected matcher output" });
  const confidence = parseMatchConfidence(parsed.data.confidence);
  if (parsed.data.choice === NONE && confidence !== null) return ok({ kind: "none", confidence, showsProduct: parsed.data.showsProduct });
  const candidate = input.candidates[labels.indexOf(parsed.data.choice)];
  return candidate && confidence !== null ? ok({ kind: "product", productId: candidate.productId, confidence, showsProduct: parsed.data.showsProduct })
    : err({ code: "INVALID_MATCHER_RESPONSE", message: "Unexpected matcher output" });
}

export const toDataUrl = (image: ImageBytes) => `data:${image.contentType};base64,${Buffer.from(image.bytes).toString("base64")}`;
