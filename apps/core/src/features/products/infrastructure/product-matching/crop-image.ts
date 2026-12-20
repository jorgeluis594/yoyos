import sharp from "sharp";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ImageBytes } from "@core/src/features/products/domain/image-identification";
import type { CropBox } from "@core/src/features/products/domain/screenshot-reading";

/** The crop keeps this share of the box on each side, so a box that is a little tight still shows the whole product. */
export const CROP_MARGIN = 0.08;
/** A box narrower than this, in pixels, after the margin is an invalid answer: the product could not be compared. */
export const MIN_CROP_SIDE = 32;

export type CropError = Readonly<{ code: "INVALID_BOX"; message: string }>;

/** The part of the image the box names (with its margin, clamped to the image), as a JPEG; `INVALID_BOX` when it is too small or the image cannot be read. */
export async function cropImage(image: ImageBytes, box: CropBox): Promise<Result<ImageBytes, CropError>> {
  try {
    const oriented = sharp(image.bytes, { limitInputPixels: 24_000_000 }).rotate();
    const { data, info } = await oriented.toBuffer({ resolveWithObject: true });
    const left = Math.max(0, Math.floor((box.x - box.width * CROP_MARGIN) * info.width));
    const top = Math.max(0, Math.floor((box.y - box.height * CROP_MARGIN) * info.height));
    const right = Math.min(info.width, Math.ceil((box.x + box.width * (1 + CROP_MARGIN)) * info.width));
    const bottom = Math.min(info.height, Math.ceil((box.y + box.height * (1 + CROP_MARGIN)) * info.height));
    if (right - left < MIN_CROP_SIDE || bottom - top < MIN_CROP_SIDE) return err({ code: "INVALID_BOX", message: "The box is too small" });
    const bytes = await sharp(data).extract({ left, top, width: right - left, height: bottom - top }).jpeg({ quality: 90 }).toBuffer();
    return ok({ bytes: new Uint8Array(bytes), contentType: "image/jpeg" });
  } catch {
    return err({ code: "INVALID_BOX", message: "The image cannot be cropped" });
  }
}
