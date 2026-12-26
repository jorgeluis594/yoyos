import { chooseValues, initialValues } from "@mobile/features/orders/domain/variant-choice";
import { askToSave, editChoice, ownChange, pickProduct, refreshChoice, startChoice } from "@mobile/features/whatsapp/domain/pending-choice";
import { currentPending, polo, polos } from "@mobile/features/whatsapp/testing/pending-fixtures";

test("marks what the buyer said and an attribute with one value, and nothing else", () => {
  const choice = startChoice(currentPending({ kind: "variant", options: [polo], known: { Color: "negro" }, quantity: 2 }), initialValues);
  expect(choice.values).toEqual({ Color: "Negro", Material: "Algodón" });
  expect(choice.quantity).toBe("2");
});

test("a new revision keeps the seller's choices that still apply and says the buyer wrote only after a touch", () => {
  const first = currentPending({ kind: "variant", options: [polo] });
  const untouched = refreshChoice(startChoice(first, initialValues), { ...first, revision: "2026-12-26T10:01:00.000Z" }, initialValues, chooseValues);
  expect(untouched.conflict).toBe(false);

  const touched = editChoice(startChoice(first, initialValues), { values: { Color: "Blanco", Talla: "M" }, quantity: "2" });
  const next = refreshChoice(touched, { ...first, revision: "2026-12-26T10:01:00.000Z", known: { Color: "Negro" }, quantity: 3 }, initialValues, chooseValues);
  expect(next).toMatchObject({ conflict: true, values: { Color: "Negro", Talla: "M" }, quantity: "3", revision: "2026-12-26T10:01:00.000Z" });
});

test("keeps the revision and what was seen from the first touch until a conflict", () => {
  const first = currentPending({ kind: "unrecognized", seen: { orderId: "o", seq: 1 } });
  const touched = pickProduct(startChoice(first, initialValues), polo, initialValues);
  const later = refreshChoice(touched, { ...first, seen: { orderId: "o", seq: 2 } }, initialValues, chooseValues);
  expect(later.seen).toEqual({ orderId: "o", seq: 1 });
  expect(refreshChoice(later, { ...first, seen: { orderId: "o", seq: 2 } }, initialValues, chooseValues, true)).toMatchObject({ seen: { orderId: "o", seq: 2 }, conflict: true });
});

test("asking saves only when it changes what is to be resolved", () => {
  const doubtful = startChoice(currentPending({ kind: "product", options: polos }), initialValues);
  expect(askToSave(doubtful)).toBeUndefined();
  expect(askToSave(pickProduct(doubtful, polo, initialValues))).toEqual({ productId: polo.id });
  expect(askToSave(startChoice(currentPending({ kind: "unrecognized" }), initialValues))).toEqual({ productId: null });
  expect(askToSave(startChoice(currentPending({ kind: "variant", options: [polo] }), initialValues))).toBeUndefined();
});

test("drops a value that is not sold with what the buyer said now", () => {
  const onlyInM = { ...polo, variants: polo.variants };
  const first = currentPending({ kind: "variant", options: [onlyInM] });
  const chosen = editChoice(startChoice(first, initialValues), { values: { Color: "Negro", Talla: "L", Material: "Algodón" } });
  const next = refreshChoice(chosen, { ...first, revision: "2026-12-26T10:01:00.000Z", known: { Color: "Blanco" } }, initialValues, chooseValues);
  expect(next.values).toEqual({ Color: "Blanco", Material: "Algodón" });
});

test("the first revision after the seller's own write is not the buyer writing, also after a touch", () => {
  const first = currentPending({ kind: "variant", options: [polo] });
  const touched = editChoice(ownChange(startChoice(first, initialValues)), { quantity: "2" });
  const next = refreshChoice(touched, { ...first, revision: "2026-12-26T10:01:00.000Z" }, initialValues, chooseValues);
  expect(next).toMatchObject({ conflict: false, own: false, revision: "2026-12-26T10:01:00.000Z" });
});

test("the buyer writing before the seller's own write is read is still told", () => {
  const first = currentPending({ kind: "variant", options: [polo], known: { Color: "negro" } });
  const asked = ownChange(editChoice(startChoice(first, initialValues), { values: { Color: "Negro", Talla: "M" } }));
  const later = { ...first, revision: "2026-12-26T10:01:00.000Z" };
  // The seller's own write can respell what was said.
  expect(refreshChoice(asked, { ...later, known: { Color: "Negro" } }, initialValues, chooseValues).conflict).toBe(false);
  expect(refreshChoice(asked, { ...later, quantity: 3 }, initialValues, chooseValues)).toMatchObject({ conflict: true, quantity: "3" });
  expect(refreshChoice(asked, { ...later, known: { Color: "Blanco" } }, initialValues, chooseValues)).toMatchObject({ conflict: true, values: { Color: "Blanco" } });
});

test("the seller's own write respelling a name or a value as core compares them is not the buyer writing", () => {
  const first = currentPending({ kind: "variant", options: [polo], known: { Color: "Café", "Tamaño": "Grande" } });
  const asked = ownChange(editChoice(startChoice(first, initialValues), { values: { Color: "Negro", Talla: "M" } }));
  const later = { ...first, revision: "2026-12-26T10:01:00.000Z" };
  const respelled: Record<string, string>[] = [{ Color: "Cafe", "Tamaño": "Grande" }, { color: "Café", "Tamaño": "Grande" }, { Color: "Café", Tamano: "Grande" }];
  for (const known of respelled) {
    expect(refreshChoice(asked, { ...later, known }, initialValues, chooseValues)).toMatchObject({ conflict: false, values: { Color: "Negro", Talla: "M" } });
  }
  expect(refreshChoice(asked, { ...later, known: { Color: "Blanco", "Tamaño": "Grande" } }, initialValues, chooseValues).conflict).toBe(true);
});

test("spaces tell two sizes apart, as core compares them", () => {
  const sized = { ...polo, variants: ["11/2", "1 1/2"].map((size, index) => ({ ...polo.variants[0]!, id: `size-${index}`, attributes: { Talla: size } })) };
  const first = currentPending({ kind: "variant", options: [sized], known: { Talla: "1 1/2" } });
  expect(startChoice(first, initialValues).values).toEqual({ Talla: "1 1/2" });
  const asked = ownChange(editChoice(startChoice(first, initialValues), {}));
  expect(refreshChoice(asked, { ...first, revision: "2026-12-26T10:01:00.000Z", known: { Talla: "11/2" } }, initialValues, chooseValues).conflict).toBe(true);
});
