import sharp from "sharp";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { LocateProduct } from "@core/src/features/products/application/identify-products-in-image";
import type { ImageBytes } from "@core/src/features/products/domain/image-identification";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";
import type { TaxonomyId } from "@core/src/features/products/domain/product-tags";
import { parseCropBox, type ProductLocation } from "@core/src/features/products/domain/screenshot-reading";

// Shared by every provider so their answers stay comparable.
export type LocatorInput = Parameters<LocateProduct>[0];
export type LocatorError = Readonly<{ code: "PRODUCT_LOCATOR_UNAVAILABLE" | "INVALID_LOCATOR_RESPONSE"; call: ModelCallSummary | null; message: string }>;

const MAX_SIDE = 1024;
export const MAX_LOCATED_TAGS = 6;

/** What a buyer's product image can look like and what is not one: the only guard against images that are not products. */
export const sellableSubjectInstructions = "A product is an item a shop could sell, such as clothing, footwear or an accessory: "
  + "photographed alone, worn (often without the face), held, on a screen, in a screenshot of a social media post, or dark, blurry or cropped. "
  + "It is not a person's face (a selfie or portrait, whatever they wear), a building, house, street or place, "
  + "a payment or transfer, a chat, a map, a receipt, a document or a meme.";

export const locatorInstructions = "The image was sent by a customer of a clothing shop. Find the one product the customer means. "
  + `${sellableSubjectInstructions} `
  + 'Answer "not_product" when the image shows no product by that definition. '
  + 'Answer "several" when the image shows several products and nothing says which one the customer means. '
  + 'Answer "nothing_stands_out" when no single product can be told from the rest or the background. '
  + 'Otherwise answer "located" with a box around the product: x and y are the top left corner, width and height the size, all from 0 to 1 of the image. '
  + "The caption of the same message, when there is one, says where to look. Without a caption take the product that is held or worn, otherwise the centered one. "
  + "With a located product also give the tags of the list that describe it, using only ids from the list, at most six. Give no tags when none fit.";

export const locatorSchemaName = "product_location";
/** The strict JSON schema every provider is asked to answer with: every field is present, the unused ones null or empty. */
export const locatorJsonSchema = {
  type: "object", additionalProperties: false, required: ["kind", "box", "tagIds"],
  properties: {
    kind: { type: "string", enum: ["located", "several", "nothing_stands_out", "not_product"] },
    box: { anyOf: [{ type: "null" }, { type: "object", additionalProperties: false, required: ["x", "y", "width", "height"],
      properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } } }] },
    tagIds: { type: "array", items: { type: "string" } },
  },
} as const;

const answerSchema = z.strictObject({
  kind: z.enum(["located", "several", "nothing_stands_out", "not_product"]),
  box: z.strictObject({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).nullable(),
  tagIds: z.array(z.string()),
});

/** The vocabulary as the model reads it: one line per tag with its id, its kind and its label. */
export function renderVocabulary(vocabulary: LocatorInput["vocabulary"]): string {
  if (!vocabulary.length) return "Tags: none.";
  return `Tags (id | label):\n${vocabulary.map((entry) => `${entry.id} | ${entry.attribute ? `${entry.attribute}: ` : ""}${entry.label}`).join("\n")}`;
}

export async function resizeForModel(image: ImageBytes): Promise<ImageBytes> {
  const bytes = await sharp(image.bytes, { limitInputPixels: 24_000_000 }).rotate()
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  return { bytes: new Uint8Array(bytes), contentType: "image/jpeg" };
}

/** The text that goes with the image: the caption, then the vocabulary. */
export const locatorText = (input: LocatorInput) => `${input.caption ? `Caption: ${input.caption}` : "No caption."}\n${renderVocabulary(input.vocabulary)}`;

/** A located answer needs a valid box; tags outside the vocabulary are dropped, never trusted. */
export function parseLocatorAnswer(output: unknown, input: LocatorInput): Result<ProductLocation, Readonly<{ reason: "schema_mismatch" | "invalid_box"; message: string }>> {
  const parsed = answerSchema.safeParse(output);
  if (!parsed.success) return err({ reason: "schema_mismatch", message: "Unexpected locator output" });
  const { kind, box, tagIds } = parsed.data;
  if (kind !== "located") return ok({ kind });
  const cropBox = box && parseCropBox(box);
  if (!cropBox) return err({ reason: "invalid_box", message: "The located box is invalid" });
  const known = new Set<string>(input.vocabulary.map(({ id }) => id));
  const tags = [...new Set(tagIds)].filter((id) => known.has(id)).slice(0, MAX_LOCATED_TAGS) as TaxonomyId[];
  return ok({ kind, box: cropBox, tags });
}
