import { describe, expect, test } from "vitest";
import { findTwin, recentProductsSql, type RecentProduct } from "@core/src/features/products/infrastructure/recent-products";

const now = new Date("2026-12-11T12:01:20.000Z");
const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000);
const since = ago(60);
const product = (seconds: number, extra: Partial<RecentProduct> = {}): RecentProduct => ({ id: "p1", name: "Blusa Lino", createdAt: ago(seconds), options: [{ name: "Talla", values: ["S", "M"] }], ...extra });
const request = { name: "blusa lino", options: [{ name: "talla", values: ["M", "s"] }] };

describe("recent twin", () => {
  test("finds a twin created 30 seconds before across a minute boundary", () => {
    expect(findTwin([product(30)], request, since)).toBe("p1");
  });
  test("does not find a twin created 61 seconds before", () => {
    expect(findTwin([product(61)], request, since)).toBeNull();
  });
  test("does not treat a product with another option value as a twin", () => {
    expect(findTwin([product(5, { options: [{ name: "Talla", values: ["S", "L"] }] })], request, since)).toBeNull();
  });
  test("looks for twins only among products created since the cutoff", () => {
    const sql = recentProductsSql("00000000-0000-4000-8000-000000000001", since);
    expect(sql.sql).toContain(`"createdAt" >=`);
    expect(sql.values).toContain(since);
  });
});
