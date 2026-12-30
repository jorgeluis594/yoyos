import { describe, expect, test } from "vitest";
import { numberPhotoProducts } from "@core/src/features/orders/domain/reader/photo-refs";
import type { ProductId } from "@core/src/features/products/domain/product";

const product = (name: string) => ({ productId: name as ProductId, name });

describe("numberPhotoProducts", () => {
  test("references are unique across the photo of the message and the recent photos", () => {
    const photos = numberPhotoProducts([{ products: [product("white"), product("black")] }, null, { products: [product("cap"), product("white")] }]);

    expect(photos.map((photo) => photo?.products.map(({ ref, name }) => `${ref} ${name}`) ?? null)).toEqual([["P1 white", "P2 black"], null, ["P3 cap", "P1 white"]]);
  });
});
