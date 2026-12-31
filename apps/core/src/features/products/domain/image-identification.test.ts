import { describe, expect, test } from "vitest";
import {
  parseEmbeddingVector, parseMatchConfidence, showsOnlyOtherQrCodes,
} from "@core/src/features/products/domain/image-identification";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("showsOnlyOtherQrCodes", () => {
  test("a photo without QR codes is not ruled out", () => {
    expect(showsOnlyOtherQrCodes([])).toBe(false);
  });

  test("a photo whose only QR is a payment or a link is ruled out", () => {
    for (const decoded of [["00020101021143650012pe.yape.example"], ["https://pay.example/yape"], ["12345", "WIFI:S:tienda;;"]]) expect(showsOnlyOtherQrCodes(decoded)).toBe(true);
  });

  test("a photo with an old product label is not ruled out, even beside a payment QR", () => {
    expect(showsOnlyOtherQrCodes([id(1)])).toBe(false);
    expect(showsOnlyOtherQrCodes(["https://pay.example/yape", id(2)])).toBe(false);
  });
});

describe("parsers", () => {
  test("parseEmbeddingVector rejects a vector with the wrong length or non-finite values", () => {
    expect(parseEmbeddingVector([0.1, 0.2, 0.3], 3)).toEqual([0.1, 0.2, 0.3]);
    for (const values of [[0.1, 0.2], [0.1, Number.NaN, 0.3], [0.1, Number.POSITIVE_INFINITY, 0.3]]) expect(parseEmbeddingVector(values, 3)).toBeNull();
  });

  test("parseMatchConfidence rejects values outside 0 to 1", () => {
    expect([0, 0.5, 1].map(parseMatchConfidence)).toEqual([0, 0.5, 1]);
    expect([-0.01, 1.01, Number.NaN].map(parseMatchConfidence)).toEqual([null, null, null]);
  });
});
