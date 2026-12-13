import { expect, test } from "vitest";
import { categoryActionSchema } from "@core/src/features/products/presentation/category-schemas";

const id = "00000000-0000-4000-8000-000000000001";

test("accepts each intent with its own fields", () => {
  for (const body of [{ intent: "create", name: "Polos" }, { intent: "rename", categoryId: id, name: "Polos" }, { intent: "delete", categoryId: id }]) {
    expect(categoryActionSchema.safeParse(body).success).toBe(true);
  }
});

test("rejects an unknown intent, extra fields, a malformed id and a body far over the name limit", () => {
  for (const body of [{ intent: "merge", name: "Polos" }, { intent: "create", name: "Polos", companyId: id }, { intent: "delete", categoryId: "not-a-uuid" },
    { intent: "delete", categoryId: id, name: "x" }, { intent: "create", name: "x".repeat(500) }, { name: "Polos" }, null]) {
    expect(categoryActionSchema.safeParse(body).success).toBe(false);
  }
});
