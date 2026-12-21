import { expect, test } from "vitest";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ImageIdentification } from "@core/src/features/products/application/identify-products-in-image";
import type { MatchConfidence } from "@core/src/features/products/domain/image-identification";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ScreenshotReading } from "@core/src/features/products/domain/screenshot-reading";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import { addedProductIds, buildScreenshotCase, caseDecisionOf, caseLabel, summarizeScreenshotCases, type ScreenshotCountRow } from "@core/src/features/orders/domain/screenshot-case";

const p15 = "00000000-0000-4000-8000-000000000015" as ProductId;
const p22 = "00000000-0000-4000-8000-000000000022" as ProductId;
const reading: ScreenshotReading = {
  location: { kind: "located", box: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 }, tags: [] },
  candidates: [{ productId: p15, sources: ["image"], imageDistance: 0.2, nameScore: null, tagMatches: 0 }],
  choice: { kind: "product", productId: p15, confidence: 0.75 as MatchConfidence },
  calls: [{ step: "locate", model: "m", usage: null, costUsd: 0.001, durationMs: 10, attempts: 1 }, { step: "choose", model: "m", usage: null, costUsd: 0.002, durationMs: 10, attempts: 1 }],
  durationMs: 1234.4,
};
const found = { kind: "found", method: "visual", productId: p15, confidence: 0.9 as MatchConfidence, candidates: 1, topDistance: 0.1 } as ImageIdentification;

test("the case decision of each identification result", () => {
  expect(caseDecisionOf(found)).toBe("chosen");
  expect(caseDecisionOf({ kind: "between", productIds: [p15, p22] })).toBe("between");
  expect(caseDecisionOf({ kind: "not_found", reason: "several_products" })).toBe("several");
  expect(caseDecisionOf({ kind: "not_found", reason: "low_confidence" })).toBe("none");
  expect(caseDecisionOf({ kind: "not_found", reason: "invalid_answer" })).toBe("failed");
  expect(caseDecisionOf({ kind: "not_product" })).toBe("not_product");
  expect(caseDecisionOf({ kind: "found", method: "qr", items: [], unknownCodes: [] })).toBeNull();
});

test("maps kept, quantity changed and not reviewed verdicts to kept and removed or undone to corrected", () => {
  for (const verdict of ["kept", "quantity_changed", "not_reviewed"] as const) expect(caseLabel("chosen", verdict, null)).toBe("kept");
  for (const verdict of ["removed", "undone"] as const) expect(caseLabel("chosen", verdict, null)).toBe("corrected");
  expect(caseLabel("chosen", null, null)).toBeNull();
});

test("labels a doubt case resolved when its pending completed with a product", () => {
  expect(caseLabel("between", null, p15)).toBe("resolved");
  expect(caseLabel("between", "removed", null)).toBeNull();
  expect(caseLabel("several", "kept", p15)).toBeNull();
});

test("keeps the model's product and confidence in a case where the pick was under the threshold", () => {
  const built = buildScreenshotCase({ messageId: "m" as ChatMessageId, chatId: "c" as ChatId, orderId: null, pendingId: null, messageAt: new Date("2026-12-01T00:00:00Z"),
    reading, identification: { kind: "not_found", reason: "low_confidence" }, taxonomyVersion: "v1", retentionDays: 90 })!;
  expect(built).toMatchObject({ decision: "none", chosenProductId: null, confidence: null, choice: { kind: "product", productId: p15, confidence: 0.75 }, durationMs: 1234 });
  expect(built.costUsd).toBeCloseTo(0.003);
  expect(built.expiresAt).toEqual(new Date("2027-03-01T00:00:00Z"));
  expect(built.box).toEqual({ x: 0.1, y: 0.1, width: 0.5, height: 0.5 });
});

test("applies the confidence of the pick on a chosen case and keeps no case for a QR hit", () => {
  const input = { messageId: "m" as ChatMessageId, chatId: "c" as ChatId, orderId: null, pendingId: null, messageAt: new Date(), reading, taxonomyVersion: "v1", retentionDays: 90 };
  expect(buildScreenshotCase({ ...input, identification: found })).toMatchObject({ decision: "chosen", chosenProductId: p15, confidence: 0.9 });
  expect(buildScreenshotCase({ ...input, identification: { kind: "found", method: "qr", items: [], unknownCodes: [] } })).toBeNull();
});

test("the products of new lines exclude the ones the order had and count a product once", () => {
  expect(addedProductIds(new Set([p15]), [p22, p22, p15])).toEqual([p22]);
  expect(addedProductIds(new Set(), [])).toEqual([]);
});

const row = (over: Partial<ScreenshotCountRow>): ScreenshotCountRow => ({ decision: "chosen", verdict: null, resolved: false, band: null, cases: 1, costUsdSum: 0.003, durationMsSum: 1000, ...over });

test("summarizes case counts by decision, label and mean cost", () => {
  const summary = summarizeScreenshotCases([
    row({ verdict: "kept", cases: 3 }), row({ verdict: "undone", cases: 1 }), row({ verdict: null, cases: 2 }),
    row({ decision: "between", resolved: true }), row({ decision: "between" }),
    row({ decision: "none", cases: 2 }), row({ decision: "several" }), row({ decision: "not_product", costUsdSum: null }), row({ decision: "failed", costUsdSum: null }),
  ]);
  expect(summary).toMatchObject({ screenshots: 13, surePicks: { total: 6, kept: 3, corrected: 1, unlabelled: 2 }, doubts: { total: 2, resolved: 1 },
    handOffs: { none: 2, several: 1 }, notProduct: 1, failed: 1 });
  expect(summary.meanDurationMs).toBeCloseTo(9000 / 13);
  expect(summary.meanCostUsd).toBeCloseTo(0.003);
});

test("counts the picks under the threshold by confidence band", () => {
  const summary = summarizeScreenshotCases([
    row({ decision: "none", band: 0.75 }), row({ decision: "none", band: 0.75, cases: 2 }), row({ decision: "none", band: 0 }), row({ decision: "none", band: null, cases: 4 }),
  ]);
  expect(summary.underThreshold.total).toBe(4);
  expect(summary.underThreshold.bands).toEqual([{ band: 0, cases: 1 }, { band: 0.5, cases: 0 }, { band: 0.55, cases: 0 }, { band: 0.6, cases: 0 }, { band: 0.65, cases: 0 },
    { band: 0.7, cases: 0 }, { band: 0.75, cases: 3 }]);
  expect(summarizeScreenshotCases([]).meanCostUsd).toBeNull();
});
