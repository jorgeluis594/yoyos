import { describe, expect, test } from "vitest";
import { listPickOf, retargetPick, type SentList } from "@core/src/features/orders/domain/reader/list-pick";
import { pending, readingInput } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent-test-support";
import type { IntentReading, RequestRef } from "@core/src/features/orders/domain/reader/readings";
import type { ProductId } from "@core/src/features/products/domain/product";

const list: SentList = { pendingId: "pending-1" as never, products: [{ productId: "a" as ProductId, name: "Polo 2" }, { productId: "b" as ProductId, name: "Gorra" }] };
const intent = (text: string, listChoice: Readonly<{ request: number; position: number; words?: string }> | null): IntentReading => ({ kind: "requests", language: "es", addresses: [],
  requests: [{ id: "R1" as RequestRef, kind: "complete_pending", quote: { source: "current", text } }], reply: { facts: "unavailable", listChoice: listChoice && { words: text, ...listChoice } } });
const said = (text: string) => readingInput({ current: { ...readingInput().current, text }, pendings: [pending(1)] });

describe("listPickOf", () => {
  test("a valid choice picks the product in that position", () => {
    expect(listPickOf(intent("el 2", { request: 1, position: 2 }), said("el 2"), list)).toMatchObject({ request: "R1", ref: "Q1", productId: "b" });
  });

  test("the choice is dropped out of the list, without its pending, with words not in the message or naming a listed product", () => {
    const two = { request: 1, position: 2 };
    expect(listPickOf(intent("el 3", { request: 1, position: 3 }), said("el 3"), list)).toBeNull();
    expect(listPickOf(intent("el 2", { request: 2, position: 2 }), said("el 2"), list)).toBeNull();
    expect(listPickOf(intent("el 2", two), readingInput({ current: said("el 2").current }), list)).toBeNull();
    expect(listPickOf(intent("el 2", { ...two, words: "el segundo" }), said("el 2"), list)).toBeNull();
    expect(listPickOf(intent("el 2", { ...two, words: "" }), said("el 2"), list)).toBeNull();
    expect(listPickOf(intent("el polo 2", two), said("el polo 2"), list)).toBeNull();
    expect(listPickOf(intent("el 2", null), said("el 2"), list)).toBeNull();
    expect(listPickOf(intent("el 2", two), said("el 2"), null)).toBeNull();
  });

  test.each([
    ["el 2", "el 2", "2", 2, false],
    ["2 del 2", "del 2", "2", 2, true],
    ["3 del 2", "del 2", "3", 3, true],
    ["el segundo, dame 2", "el segundo", "2", 2, true],
    ["quiero 2 del segundo", "del segundo", "2", 2, true],
    ["dos del 2", "del 2", "dos", 2, true],
    ["el 2, quiero dos", "el 2", "dos", 2, true],
    ["el 2", "2", "el 2", 2, false],
  ])("in «%s» the number that picks the line is not a quantity, and a quantity is kept", (text, words, quantityWords, value, kept) => {
    const pick = listPickOf(intent(text, { request: 1, position: 2, words }), said(text), list);
    const quantity = { value, mode: "set" as const, quote: { source: "current" as const, text: quantityWords } };
    const [retargeted] = retargetPick([{ complete: true, request: { request: "R1" as RequestRef, kind: "complete_pending", target: { kind: "none" }, values: [], price: null, changeVerb: null, quantity } }], pick);
    expect(retargeted!.request).toMatchObject({ target: { kind: "pending", ref: "Q1", named: { text } }, quantity: kept ? quantity : null });
  });

  test.each([
    ["only the number as the request's words", "el 2", "2", "el 2", "2", false],
    ["the picking words cut to the number and the quantity quoted with its article", "quiero el 2", "el 2", "2", "el 2", false],
    ["a request cut inside a word keeps a number said apart", "quiero 2 del segundo", "iero 2 del segundo", "del segundo", "2", true],
  ])("with %s, «%s» keeps a quantity only when it is said apart from the pick", (_, text, requestWords, picking, quantityWords, kept) => {
    const pick = listPickOf(intent(requestWords, { request: 1, position: 2, words: picking }), said(text), list);
    const quantity = { value: 2, mode: "set" as const, quote: { source: "current" as const, text: quantityWords } };
    const [retargeted] = retargetPick([{ complete: true, request: { request: "R1" as RequestRef, kind: "complete_pending", target: { kind: "none" }, values: [], price: null, changeVerb: null, quantity } }], pick);
    expect(retargeted!.request.quantity).toEqual(kept ? quantity : null);
  });
});
