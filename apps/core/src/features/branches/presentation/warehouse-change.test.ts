import { expect, test } from "vitest";
import { warehouseChangeLines } from "@core/src/features/branches/presentation/warehouse-change";

test("moving the main branch to a warehouse without stock warns that the catalog shows sold out", () => {
  expect(warehouseChangeLines({ isMain: true }, { hasStock: false })).toEqual(["places.changeBody", "places.changeCatalog", "places.changeEmpty"]);
  expect(warehouseChangeLines({ isMain: true }, { hasStock: true })).toEqual(["places.changeBody", "places.changeCatalog"]);
  expect(warehouseChangeLines({ isMain: false }, { hasStock: false })).toEqual(["places.changeBody"]);
});
