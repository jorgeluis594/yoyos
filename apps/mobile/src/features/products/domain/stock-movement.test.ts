import { appendPage, movementDate, signedQuantity, variantLabel, type StockMovement } from "./stock-movement";

const movement = (id: string) => ({ id } as StockMovement);

test("quantities carry their sign with the typographic minus", () => {
  expect([signedQuantity(12), signedQuantity(-2), signedQuantity(0)]).toEqual(["+12", "−2", "0"]);
});

test("a product without options is named alone and one with options joins the combination", () => {
  expect(variantLabel({ productName: "Polo básico", optionValues: ["M", "Azul"] })).toBe("Polo básico · M / Azul");
  expect(variantLabel({ productName: "Gorra", optionValues: [] })).toBe("Gorra");
});

test("the date is shown in Lima time", () => {
  expect(movementDate("2026-12-18T21:42:00.000Z")).toBe("18/12/2026 16:42");
  expect(movementDate("2026-12-19T05:05:00.000Z")).toBe("19/12/2026 00:05");
});

test("a page that repeats a loaded movement does not show it twice", () => {
  expect(appendPage([movement("a"), movement("b")], [movement("b"), movement("c")]).map((entry) => entry.id)).toEqual(["a", "b", "c"]);
});
