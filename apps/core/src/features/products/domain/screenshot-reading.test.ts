import { describe, expect, test } from "vitest";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { MatchConfidence } from "@core/src/features/products/domain/image-identification";
import type { TaxonomyId } from "@core/src/features/products/domain/product-tags";
import { acceptScreenshotChoice, assembleScreenshotCandidates, parseCropBox } from "@core/src/features/products/domain/screenshot-reading";

const p = (n: number) => `product-${n}` as ProductId;
const image = (...numbers: number[]) => numbers.map((n) => ({ productId: p(n), distance: n / 10 }));
const tags = (...numbers: number[]) => numbers.map((n) => ({ productId: p(n), nameScore: n % 2 ? 0.5 : null, tagIds: ["tag"] as TaxonomyId[] }));
const min = 0.8 as MatchConfidence;
const confidence = (value: number) => value as MatchConfidence;

describe("screenshot reading rules", () => {
  test("rejects a crop box outside the image or with no area", () => {
    expect(parseCropBox({ x: 0.1, y: 0.2, width: 0.5, height: 0.4 })).toEqual({ x: 0.1, y: 0.2, width: 0.5, height: 0.4 });
    expect(parseCropBox({ x: 0.5, y: 0.5, width: 0.51, height: 0.5 })).toEqual({ x: 0.5, y: 0.5, width: 0.5, height: 0.5 });
    for (const box of [{ x: -0.1, y: 0, width: 0.5, height: 0.5 }, { x: 0.6, y: 0, width: 0.6, height: 0.5 }, { x: 0, y: 0, width: 0, height: 0.5 },
      { x: 0, y: 0, width: 0.5, height: -0.2 }, { x: 1.2, y: 0, width: 0.1, height: 0.1 }, { x: Number.NaN, y: 0, width: 0.5, height: 0.5 }]) {
      expect(parseCropBox(box)).toBeNull();
    }
  });

  test("puts at most two recent products first, then alternates image and tag candidates up to the cap", () => {
    const list = assembleScreenshotCandidates({ recent: [p(9), p(8), p(7)], image: image(1, 2, 3), tagsName: tags(4, 5, 6), limit: 6 });
    expect(list.map(({ productId }) => productId)).toEqual([p(9), p(8), p(1), p(4), p(2), p(5)]);
    expect(assembleScreenshotCandidates({ recent: [], image: image(1, 2), tagsName: [], limit: 6 }).map(({ productId }) => productId)).toEqual([p(1), p(2)]);
  });

  test("keeps every source of a candidate that two sources brought", () => {
    const [first, second] = assembleScreenshotCandidates({ recent: [p(1)], image: image(1, 2), tagsName: tags(2), limit: 6 });
    expect(first).toEqual({ productId: p(1), sources: ["recent", "image"], imageDistance: 0.1, nameScore: null, tagMatches: 0 });
    expect(second).toEqual({ productId: p(2), sources: ["image", "tags_name"], imageDistance: 0.2, nameScore: null, tagMatches: 1 });
  });

  test("accepts a chosen candidate at the minimum confidence and rejects it just under it", () => {
    const pick = (value: number) => acceptScreenshotChoice({ kind: "product", productId: p(1), confidence: confidence(value) }, [p(1), p(2)], min);
    expect(pick(0.8)).toEqual({ kind: "found", productId: p(1), confidence: 0.8 });
    expect(pick(0.79)).toEqual({ kind: "rejected", reason: "low_confidence" });
  });

  test("treats a choice outside the candidates as no match", () => {
    expect(acceptScreenshotChoice({ kind: "product", productId: p(5), confidence: confidence(0.99) }, [p(1)], min)).toEqual({ kind: "rejected", reason: "no_visual_match" });
    expect(acceptScreenshotChoice({ kind: "none" }, [p(1)], min)).toEqual({ kind: "rejected", reason: "no_visual_match" });
    expect(acceptScreenshotChoice({ kind: "between", productIds: [p(1), p(5)] }, [p(1), p(2)], min)).toEqual({ kind: "rejected", reason: "no_visual_match" });
  });

  test("accepts a doubt only between two and four distinct candidates", () => {
    const all = [p(1), p(2), p(3), p(4), p(5)];
    expect(acceptScreenshotChoice({ kind: "between", productIds: [p(1), p(2)] }, all, min)).toEqual({ kind: "between", productIds: [p(1), p(2)] });
    expect(acceptScreenshotChoice({ kind: "between", productIds: [p(1), p(2), p(3), p(4)] }, all, min)).toMatchObject({ kind: "between" });
    expect(acceptScreenshotChoice({ kind: "between", productIds: [p(1), p(2), p(3), p(4), p(5)] }, all, min)).toMatchObject({ kind: "rejected" });
    expect(acceptScreenshotChoice({ kind: "between", productIds: [p(1), p(1)] }, all, min)).toMatchObject({ kind: "rejected" });
  });
});
