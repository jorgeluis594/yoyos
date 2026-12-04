import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { deleteCategory } from "@core/src/features/products/application/delete-category";
import { access, transaction } from "@core/src/features/products/application/category-fakes";

test("reports the assignments removed with the category", async () => {
  expect(await deleteCategory({ categoryId: "c1" }, access, { transaction, deleteCategory: async () => ok(8) })).toEqual({ success: true, data: { existed: true, removedAssignments: 8 } });
});

test("deleting a category that no longer exists succeeds", async () => {
  expect(await deleteCategory({ categoryId: "gone" }, access, { transaction, deleteCategory: async () => ok(null) })).toEqual({ success: true, data: { existed: false, removedAssignments: 0 } });
});

test("passes a persistence failure through", async () => {
  const failure = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" };
  expect(await deleteCategory({ categoryId: "c1" }, access, { transaction, deleteCategory: async () => err(failure) })).toEqual({ success: false, error: failure });
});
