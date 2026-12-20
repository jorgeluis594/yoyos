import sharp from "sharp";
import { describe, expect, test } from "vitest";
import { cropImage } from "@core/src/features/products/infrastructure/product-matching/crop-image";

const image = async (width: number, height: number) =>
  ({ bytes: new Uint8Array(await sharp({ create: { width, height, channels: 3, background: "#888" } }).png().toBuffer()), contentType: "image/png" });
const sizeOf = async (bytes: Uint8Array) => { const { width, height } = await sharp(bytes).metadata(); return [width, height]; };

describe("cropImage", () => {
  test("crops the box with an 8% margin on each side", async () => {
    const result = await cropImage(await image(1000, 500), { x: 0.25, y: 0.2, width: 0.5, height: 0.5 });
    expect(result.success && await sizeOf(result.data.bytes)).toEqual([580, 290]);
  });

  test("clamps the margin to the image edges", async () => {
    const result = await cropImage(await image(1000, 500), { x: 0, y: 0, width: 1, height: 1 });
    expect(result.success && await sizeOf(result.data.bytes)).toEqual([1000, 500]);
  });

  test("answers INVALID_BOX for a box narrower than 32 px or an unreadable image", async () => {
    expect(await cropImage(await image(1000, 500), { x: 0.5, y: 0.5, width: 0.01, height: 0.5 })).toMatchObject({ success: false, error: { code: "INVALID_BOX" } });
    expect(await cropImage({ bytes: new Uint8Array([1, 2]), contentType: "image/png" }, { x: 0, y: 0, width: 1, height: 1 })).toMatchObject({ success: false, error: { code: "INVALID_BOX" } });
  });
});
