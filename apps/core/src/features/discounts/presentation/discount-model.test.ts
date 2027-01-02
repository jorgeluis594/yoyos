import { expect, test } from "vitest";
import type { StoredPromotion } from "@core/src/features/discounts/domain/promotion";
import { orderDiscounts, type ListedDiscount } from "@core/src/features/discounts/domain/discount";
import { freeDeliveryIssues, promotionValue, typedNumber, verifyPromotion } from "@core/src/features/discounts/presentation/discount-model";
import type { PromotionBody } from "@core/src/features/discounts/presentation/discount-actions";

const sent: PromotionBody = { id: "p", version: null, name: "Polos", value: { kind: "amount", amount: 10 }, productIds: ["a", "b"], startsOn: "2026-12-20", endsOn: "2026-12-27" };
const stored: StoredPromotion = { id: "p", version: 1, name: "Polos", value: { kind: "amount", amount: { amount: 10, currency: "PEN" } }, productIds: ["b", "a"],
  startsOn: "2026-12-20", endsOn: "2026-12-27", switchedOff: false, createdAt: new Date(0) };

test("a lost answer is saved when core has what was sent, not saved when nothing moved and changed otherwise", () => {
  expect(verifyPromotion(null, sent, "PEN")).toBe("not_saved");
  expect(verifyPromotion(stored, sent, "PEN")).toBe("saved");
  expect(verifyPromotion(stored, { ...sent, version: 1 }, "PEN")).toBe("not_saved");
  expect(verifyPromotion({ ...stored, version: 2, name: "De otra persona" }, { ...sent, version: 1 }, "PEN")).toBe("changed");
});

test("the list shows active, scheduled, switched off and ended, the newest first within each", () => {
  const row = (id: string, day: number): ListedDiscount => ({ kind: "promotion", id, name: id, startsOn: "2026-12-20", endsOn: null, switchedOff: false, createdAt: new Date(day) });
  const states = { old: "active", new: "active", later: "scheduled", off: "off", done: "ended" } as const;
  const rows = [row("done", 9), row("off", 8), row("old", 1), row("later", 7), row("new", 2)];
  expect(orderDiscounts(rows, (found) => states[found.id as keyof typeof states]).map((found) => found.id)).toEqual(["new", "old", "later", "off", "done"]);
});

test("a number with more than two decimals is refused, so a thousands mark is never read as one sol", () => {
  const delivery = (minimum: string) => freeDeliveryIssues({ name: "Envío", minimum, zones: "all", zoneIds: [], startsOn: "2026-12-20", endsOn: "" });
  for (const text of ["1,000", "1.000"]) {
    expect(delivery(text).minimum).toBe(true);
    expect(promotionValue({ kind: "amount", value: text }, "PEN")).toBeNull();
  }
  expect(delivery("10,50")).toEqual({});
  expect(typedNumber("10,50")).toBe(10.5);
});
