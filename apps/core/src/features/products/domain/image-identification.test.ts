import { describe, expect, test } from "vitest";
import {
  parseEmbeddingVector, parseMatchConfidence, selectProductCode,
} from "@core/src/features/products/domain/image-identification";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("selectProductCode", () => {
  test("selectProductCode skips with no_qr_code when nothing was decoded", () => {
    expect(selectProductCode([])).toEqual({ kind: "skip", reason: "no_qr_code" });
  });

  test("selectProductCode skips with unrecognized_qr_code when no decoded value is a UUID", () => {
    expect(selectProductCode(["https://pay.example/yape", "12345"])).toEqual({ kind: "skip", reason: "unrecognized_qr_code" });
  });

  test("selectProductCode keeps only UUID codes without duplicates in reading order", () => {
    expect(selectProductCode([id(2), "https://x.test", id(1), id(2)])).toEqual({ kind: "codes", codes: [id(2), id(1)] });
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
