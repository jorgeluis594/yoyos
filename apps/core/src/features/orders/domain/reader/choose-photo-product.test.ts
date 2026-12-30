import { describe, expect, test } from "vitest";
import { assignAskedValues, choosePhotoProduct, comparableValue, differsOnlyInMeasure, valueState,
  type InPhoto, type PhotoValue, type RequestAbout, type SameModelProduct, type ValueAnswer } from "@core/src/features/orders/domain/reader/choose-photo-product";
import type { ExtractedRequest } from "@core/src/features/orders/domain/reader/readings";
import type { VerifiedRequest } from "@core/src/features/orders/domain/reader/quotes";
import type { RequestRef } from "@core/src/features/orders/domain/reader/refs";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";

const product = (productId: string, name: string, attributes: Record<string, string[]>): ProductForReading => ({
  productId: productId as ProductId, name, hidden: false, sellable: true, tags: [], variants: [],
  attributes: Object.entries(attributes).map(([attributeName, values]) => ({ name: attributeName, values })),
});

const black = product("black", "Polo básico negro", { Talla: ["M", "L"] });
const white = product("white", "Polo básico blanco", { Talla: ["M", "L"] });
const water500 = product("w500", "Agua San Luis 500 ml", { Capacidad: ["500 ml"] });
const water1 = product("w1", "Agua San Luis 1 L", { Capacidad: ["1 L"] });
const yogurt = product("y", "Yogurt bebible", { Sabor: ["Fresa", "Vainilla"], Capacidad: ["500 ml", "1 L"] });

const value = (shown: ProductForReading | null, text: string, inPhoto: InPhoto, answer?: ValueAnswer, position: number | null = 0): PhotoValue =>
  ({ text, inPhoto, position, state: shown ? valueState(shown, text, inPhoto, answer) : { kind: "unread" } });
const same = (other: ProductForReading, confidence: number, shows: number[] = [], lacks: string[] = []): SameModelProduct => ({ product: other, confidence, shows, lacks });
const missing = (attribute: string): ValueAnswer => ({ kind: "unmatched", attribute });
const none: ValueAnswer = { kind: "unmatched", attribute: null };

describe("valueState", () => {
  test("a value written as the catalog writes it needs no model, and numbers part from letters", () => {
    expect(valueState(yogurt, "1L", "unknown", undefined)).toEqual({ kind: "sold", attribute: "Capacidad", value: "1 L" });
    expect(comparableValue("1,5L")).toBe("1.5 l");
  });
  test("an option the product does not have is covered by its name or by the photo, and foreign otherwise", () => {
    expect(valueState(water1, "L", "unknown", none)).toEqual({ kind: "covered" });
    expect(valueState(black, "negro", "yes", none)).toEqual({ kind: "covered" });
    expect(valueState(black, "blanco", "no", none)).toEqual({ kind: "foreign" });
    expect(valueState(black, "blanco", "no", undefined)).toEqual({ kind: "unread" });
  });
});

describe("choosePhotoProduct", () => {
  test("a request without a value is about the shown product, and about nothing without one", () => {
    expect(choosePhotoProduct(black, [], [])).toEqual({ kind: "photo_product" });
    expect(choosePhotoProduct(null, [], [])).toEqual({ kind: "not_identified" });
  });

  test("a value the product sells stays on it, and an unread one adds nothing", () => {
    expect(choosePhotoProduct(black, [value(black, "M", "unknown")], [same(white, 0.9)])).toEqual({ kind: "photo_product" });
    expect(choosePhotoProduct(black, [value(black, "blanco", "no")], [])).toEqual({ kind: "unread" });
    expect(choosePhotoProduct(black, [value(black, "M", "unknown"), value(black, "L", "unknown")], [])).toEqual({ kind: "unread" });
  });

  test("another product shown in the asked value answers it, and is checked for the other values later", () => {
    const values = [value(black, "blanco", "no", none, 0), value(black, "XL", "unknown", missing("Talla"), 1)];
    expect(choosePhotoProduct(black, values, [same(white, 0.9, [0])])).toEqual({ kind: "same_model", productId: white.productId });
  });

  test("a match that is not certain is offered and not added", () => {
    expect(choosePhotoProduct(black, [value(black, "blanco", "no", none)], [same(white, 0.6, [0])])).toEqual({ kind: "unclear", productIds: [white.productId] });
  });

  test("the catalog proves a product that differs only in the measure", () => {
    const asked = value(water500, "1L", "unknown", missing("Capacidad"));
    expect(differsOnlyInMeasure(water500, water1, asked)).toBe(true);
    expect(choosePhotoProduct(water500, [asked], [same(water1, 0.9)])).toEqual({ kind: "same_model", productId: water1.productId });
    expect(differsOnlyInMeasure(black, white, value(black, "XL", "unknown", missing("Talla")))).toBe(false);
  });

  test("another product that sells the value the photo cannot tell is no answer without a proof", () => {
    const xl = product("x", "Polo básico blanco", { Talla: ["XL"] });
    expect(choosePhotoProduct(black, [value(black, "XL", "unknown", missing("Talla"))], [same(xl, 0.9)]))
      .toEqual({ kind: "no_value", attribute: "Talla", asked: "XL", offered: ["M", "L"] });
  });

  test("a value that does not exist names the option, or else the products that were looked at", () => {
    expect(choosePhotoProduct(yogurt, [value(yogurt, "lúcuma", "no", missing("sabor"))], [])).toEqual({ kind: "no_value", attribute: "Sabor", asked: "lúcuma", offered: ["Fresa", "Vainilla"] });
    expect(choosePhotoProduct(black, [value(black, "rojo", "no", none)], [same(white, 0.9)])).toEqual({ kind: "no_product", productIds: [black.productId, white.productId] });
  });

  test("a same model whose own mention says it lacks the value does not have it, whatever its photo shows", () => {
    expect(choosePhotoProduct(black, [value(black, "blanco", "no", none)], [same(white, 0.9, [0], ["blanco"])])).toMatchObject({ kind: "no_product" });
  });

  test("1.5 L is not 5 L", () => {
    const big = product("w15", "Agua San Luis 1.5 L", { Capacidad: ["1.5 L"] });
    expect(comparableValue("1,5 L")).not.toBe(comparableValue("5 L"));
    expect(valueState(big, "5 L", "unknown", undefined)).toEqual({ kind: "unread" });
    expect(valueState(big, "1,5L", "unknown", undefined)).toEqual({ kind: "sold", attribute: "Capacidad", value: "1.5 L" });
  });

  test("the other values of the request narrow two certain matches", () => {
    const tall = product("tall", "Polo básico blanco largo", { Talla: ["XL"] });
    const values = [value(black, "blanco", "no", none, 0), value(black, "XL", "unknown", missing("Talla"), 1)];
    expect(choosePhotoProduct(black, values, [same(white, 0.9, [0]), same(tall, 0.9, [0])])).toEqual({ kind: "same_model", productId: tall.productId });
  });

  test("a value sold in another combination keeps the product with that value", () => {
    const shirt = product("s", "Camisa", { Color: ["Negro", "Blanco"], Talla: ["M", "L"] });
    const values = [value(shirt, "blanco", "no", { kind: "mapped", attribute: "Color", value: "Blanco" }, 0), value(shirt, "M", "unknown", undefined, 1)];
    expect(choosePhotoProduct(shirt, values, [same(white, 0.9, [0])])).toEqual({ kind: "photo_product" });
  });

  test.each(["Tono", "Cor", "Sabor", "Presentación"])("a missing value is matched to the catalog attribute under any name, such as %s", (attribute) => {
    const shop = product("p", "Base", { [attribute]: ["Uno", "Dos"] });
    expect(choosePhotoProduct(shop, [value(shop, "tres", "no", missing(attribute))], [])).toEqual({ kind: "no_value", attribute, asked: "tres", offered: ["Uno", "Dos"] });
  });

  test("without a shown product only a certain match proven by its photo is added", () => {
    expect(choosePhotoProduct(null, [value(null, "blanco", "no")], [same(white, 0.9, [0])])).toEqual({ kind: "same_model", productId: white.productId });
    expect(choosePhotoProduct(null, [value(null, "blanco", "no")], [same(white, 0.6, [0])])).toEqual({ kind: "not_identified" });
  });
});

describe("assignAskedValues", () => {
  const request = (id: string, kind: ExtractedRequest["kind"], words: string[] = [], quantity: string | null = null): VerifiedRequest => ({ complete: true, request: {
    request: id as RequestRef, kind, target: { kind: "photo_same_message" }, values: words.map((text) => ({ attributeWords: null, valueWords: { source: "current", text } })),
    quantity: quantity ? { value: 1, mode: "add", quote: { source: "current", text: quantity } } : null, price: null, changeVerb: null,
  } });
  const assign = (requests: VerifiedRequest[], values: PhotoValue[], about: RequestAbout[] = requests.map(() => "photo"), complete = true, confirmed: RequestRef[] = []) =>
    assignAskedValues({ requests, values, complete, hasShown: true, confirmed: new Set(confirmed), about: new Map(requests.map((entry, index) => [entry.request.request, about[index]!])) });
  const blanco = value(black, "blanco", "no", none);

  test("with no request code adds one for the values the photo does not show", () => {
    expect(assign([], [blanco]).requests).toMatchObject([{ request: { request: "R0", kind: "add", values: [{ valueWords: { text: "blanco" } }] } }]);
  });

  test("a lost value goes to the only request about the photo", () => {
    expect(assign([request("R1", "add", [], "1")], [blanco])).toMatchObject({ doubt: false, requests: [{ request: { values: [{ valueWords: { text: "blanco" } }] } }] });
  });

  test("with a request lost or two candidates the value raises a doubt and the plain add is not applied", () => {
    expect(assign([request("R1", "add")], [blanco], ["photo"], false)).toMatchObject({ doubt: true, withheld: new Set(["R1"]) });
    expect(assign([request("R1", "add")], [blanco], ["other"])).toMatchObject({ doubt: true, withheld: new Set() });
  });

  test("with one of two requests lost, only an add with a confirmed value and a quantity of its own is applied", () => {
    const lostOne = (quantity: string | null, confirmed: RequestRef[]) => assign([request("R1", "add", ["negro"], quantity)], [blanco], ["photo"], false, confirmed);
    expect(lostOne("uno negro", ["R1" as RequestRef])).toMatchObject({ doubt: true, withheld: new Set() });
    expect(lostOne(null, ["R1" as RequestRef]).withheld).toEqual(new Set(["R1"]));
    expect(lostOne("uno negro", []).withheld).toEqual(new Set(["R1"]));
  });

  test("an add beside one that carries the value needs a quantity of its own", () => {
    expect(assign([request("R1", "add"), request("R2", "add", ["blanco"])], [blanco]).withheld).toEqual(new Set(["R1"]));
    expect(assign([request("R1", "add", [], "uno así"), request("R2", "add", ["blanco"], "uno en blanco")], [blanco]).withheld).toEqual(new Set());
  });
});
