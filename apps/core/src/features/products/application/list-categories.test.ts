import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { listCategories } from "@core/src/features/products/application/list-categories";
import type { CategoryWithCount } from "@core/src/features/products/domain/category";

const row = (name: string, productCount: number) => ({ id: name as never, name: name as never, productCount }) satisfies CategoryWithCount;

test("orders categories A–Z ignoring case and accents and keeps each count", async () => {
  const result = await listCategories({ readCategories: async () => ok([row("Polos", 3), row("Álbumes", 0), row("casacas", 8)]) });
  expect(result).toEqual({ success: true, data: [row("Álbumes", 0), row("casacas", 8), row("Polos", 3)] });
});

test("passes a failed read through", async () => {
  const failure = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" };
  expect(await listCategories({ readCategories: async () => err(failure) })).toEqual({ success: false, error: failure });
});
