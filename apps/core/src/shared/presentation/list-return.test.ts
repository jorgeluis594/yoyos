import { expect, test } from "vitest";
import { listReturnPath } from "@core/src/shared/presentation/list-return";

const form = "/es-PE/discounts/promotions/new";

test("returns to the filtered page of the list only for a list path of the same locale", () => {
  expect(listReturnPath("discounts", { from: "/es-PE/discounts?state=ended&page=2" }, form)).toBe("/es-PE/discounts?state=ended&page=2");
  for (const from of ["https://otro.example/es-PE/discounts", "/es-PE/discounts/promotions/x", "/es-PE/customers", "/pt-BR/discounts?page=2", 3]) {
    expect(listReturnPath("discounts", { from }, form), String(from)).toBe("/es-PE/discounts");
  }
  expect(listReturnPath("discounts", null, form)).toBe("/es-PE/discounts");
});
