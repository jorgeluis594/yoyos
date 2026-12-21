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

/** What the buyer points at, for any kind of store: the item the image is composed around, boxed whole for the catalog search. The only guard against images that are not products. */
export const locatorInstructions = "The image was sent by a customer to a store that sells on social media; the store can sell any kind of goods. Find the one product the customer means and box all of it. "
  + "The box is cropped to search the catalog by appearance, so include the whole item, estimating the parts hidden behind hands or app overlays (banners, comments, buttons, prices), and prefer a slightly loose box over a tight one. "
  + "The product is what the image is composed around: the item held up, shown, pointed at, tried on, or posted alone, not the person or the background. The caption, when there is one, says which item. "
  + 'Answer "located" with x and y (top left corner), width and height, as fractions from 0 to 1 of the image. '
  + 'Answer "not_product" for a selfie or portrait, a place, a payment receipt, a chat, a map, a document or a meme; "several" when several products appear and nothing singles one out; '
  + '"nothing_stands_out" when no product can be told from the rest or the background. '
  + "With a located product give up to six tag ids from the list that describe it, or none if none fit.";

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
