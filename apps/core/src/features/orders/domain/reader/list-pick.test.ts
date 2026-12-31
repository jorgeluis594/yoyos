import { describe, expect, test } from "vitest";
import { listPickOf, retargetPick, type SentList } from "@core/src/features/orders/domain/reader/list-pick";
import { pending, readingInput } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent-test-support";
import type { IntentReading, RequestRef } from "@core/src/features/orders/domain/reader/readings";
import type { ProductId } from "@core/src/features/products/domain/product";

const list: SentList = { pendingId: "pending-1" as never, products: [{ productId: "a" as ProductId, name: "Polo 2" }, { productId: "b" as ProductId, name: "Gorra" }] };
const input = readingInput({ pendings: [pending(1)] });
const intent = (text: string, listChoice: Readonly<{ request: number; position: number }> | null): IntentReading => ({ kind: "requests", language: "es", addresses: [],
  requests: [{ id: "R1" as RequestRef, kind: "complete_pending", quote: { source: "current", text } }], reply: { facts: "unavailable", listChoice } });

describe("listPickOf", () => {
  test("a valid choice picks the product in that position", () => {
    expect(listPickOf(intent("el 2", { request: 1, position: 2 }), input, list)).toMatchObject({ request: "R1", ref: "Q1", productId: "b" });
  });

  test("the choice is dropped out of the list, without its pending, or when the words name a listed product", () => {
    expect(listPickOf(intent("el 3", { request: 1, position: 3 }), input, list)).toBeNull();
    expect(listPickOf(intent("el 2", { request: 2, position: 2 }), input, list)).toBeNull();
    expect(listPickOf(intent("el 2", { request: 1, position: 2 }), readingInput(), list)).toBeNull();
    expect(listPickOf(intent("el polo 2", { request: 1, position: 2 }), input, list)).toBeNull();
    expect(listPickOf(intent("el 2", null), input, list)).toBeNull();
    expect(listPickOf(intent("el 2", { request: 1, position: 2 }), input, null)).toBeNull();
  });

  test("the number that picks the line is not a quantity", () => {
    const pick = listPickOf(intent("el 2", { request: 1, position: 2 }), input, list)!;
    const [retargeted] = retargetPick([{ complete: true, request: { request: "R1" as RequestRef, kind: "complete_pending", target: { kind: "none" }, values: [], price: null, changeVerb: null,
      quantity: { value: 2, mode: "set", quote: { source: "current", text: "2" } } } }], pick);
    expect(retargeted!.request).toMatchObject({ target: { kind: "pending", ref: "Q1", named: { text: "el 2" } }, quantity: null });
  });
});
