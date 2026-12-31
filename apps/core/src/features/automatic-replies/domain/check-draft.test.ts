import type { Money } from "@shared/money";
import { describe, expect, test } from "vitest";
import { checkDraft, uncoveredWords, type DraftSentence } from "@core/src/features/automatic-replies/domain/check-draft";
import type { ReplyContent } from "@core/src/features/automatic-replies/domain/reply-content";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

const polo = { variantId: "v1" as VariantId, product: "Polo básico", values: ["Negro", "M"], quantity: 2 };
const gorra = { variantId: "v2" as VariantId, product: "Gorra trucker", values: ["Azul"], quantity: 1 };
const link = "https://kira.yoyos.lat/checkout/abc123";

const content = (overrides: Partial<ReplyContent> = {}): ReplyContent =>
  ({ language: "es", changes: [], unavailable: [], stillMissing: [], question: null, complete: null, ...overrides });
const complete = content({
  changes: [{ ...polo, kind: "added" }, { ...gorra, kind: "added" }],
  complete: { orderId: "o1" as OrderId, lines: [polo, gorra], total: { amount: 100, currency: "PEN" }, link },
});

const say = (about: DraftSentence["about"], text: string, position: number | null = null): DraftSentence => ({ about, position, text });
const poloText = say("change", "Listo, 2 Polo básico negro en M.", 0);
const gorraText = say("change", "Y una Gorra trucker azul.", 1);
const total = say("total", "{{total}}");
const checkout = say("link", "Revísalo y confírmalo aquí: {{link}}");
const right = [say("greeting", "¡Hola!"), poloText, gorraText, total, checkout, say("closing", "¡Gracias!")];

const combination = content({
  unavailable: [{ kind: "combination", productId: "p1" as ProductId, product: "Polo básico", values: [{ attribute: "Color", value: "Blanco" }, { attribute: "Talla", value: "M" }] }],
});
const sizes = content({
  question: { kind: "options", pendingId: "q1" as ChatPendingId, quantity: 1, product: "Polo básico", options: [{ name: "Talla", values: ["S", "M", "L"] }] },
});
const products = content({
  question: { kind: "which_product", pendingId: "q1" as ChatPendingId, products: [{ productId: "p1" as ProductId, name: "Casaca jean" }, { productId: "p2" as ProductId, name: "Casaca cuero" }] },
});

const formatAmount = ({ amount, currency }: Money) => (currency === "BRL" ? `R$ ${amount.toFixed(2).replace(".", ",")}` : `S/ ${amount.toFixed(2)}`);

const codeOf = (draft: readonly DraftSentence[], of: ReplyContent, catalog: readonly string[] = []) => {
  const checked = checkDraft(draft, of, catalog, formatAmount);
  return checked.success ? "passed" : checked.error.code;
};
const replacing = (about: DraftSentence["about"], text: string, position: number | null = null) =>
  right.map((sentence) => (sentence.about === about && sentence.position === position ? { ...sentence, text } : sentence));

describe("checkDraft", () => {
  test("a right text in Spanish and one in Portuguese pass, with the total and the link put by core", () => {
    expect(checkDraft(right, complete, [], formatAmount)).toEqual({ success: true,
      data: `¡Hola! Listo, 2 Polo básico negro en M. Y una Gorra trucker azul. Total: S/ 100.00. Revísalo y confírmalo aquí: ${link} ¡Gracias!` });

    const portuguese = content({ language: "pt", changes: [{ ...polo, kind: "added" }],
      complete: { orderId: "o1" as OrderId, lines: [polo], total: { amount: 70, currency: "BRL" }, link } });
    expect(checkDraft([say("change", "Pronto, 2 Polo básico negro M.", 0), total, say("link", "Confirme aqui: {{link}}")], portuguese, [], formatAmount))
      .toEqual({ success: true, data: `Pronto, 2 Polo básico negro M. Total: R$ 70,00. Confirme aqui: ${link}` });
  });

  test("the check rejects a wrong amount, swapped quantities, another product and a missing mark", () => {
    const wrong: readonly (readonly DraftSentence[])[] = [
      replacing("total", "Total: S/ 30.00"),
      replacing("total", "Total: S/ 35.00"),
      replacing("total", "{{total}} en total, son 30 soles"),
      replacing("change", "2 Polo básico negro M a S/ 70.00 cada uno.", 0),
      replacing("change", "2 Polo básico negro M a setenta cada uno.", 0),
      [say("change", "1 Polo básico negro en M.", 0), say("change", "2 Gorra trucker azul.", 1), total, checkout],
      replacing("change", "2 Polo básico negro M y una Casaca jean.", 0),
      replacing("change", "2 Polo básico negro M y una Gorra trucker.", 0),
      replacing("closing", "Son cien soles."),
      replacing("greeting", "Hay descuento hoy"),
      replacing("link", "Confírmalo aquí."),
      replacing("link", "{{link}} {{link}}"),
      replacing("closing", "Aquí {{link}}"),
      right.filter(({ about }) => about !== "total"),
      right.filter(({ about }) => about !== "link"),
      right.filter((sentence) => sentence !== right[2]),
      [...right, poloText],
      [...right, say("unavailable", "No viene en XL.", 0)],
    ];
    for (const draft of wrong) expect(codeOf(draft, complete, ["Casaca jean"]), draft.map(({ text }) => text).join(" ")).not.toBe("passed");
    expect(codeOf(replacing("change", "2 Polo básico negro M y Casaca jean.", 0), complete, ["Casaca jean"])).toBe("FOREIGN_NAME");
    expect(codeOf([total], content())).toBe("WRONG_ELEMENTS");
  });

  test("a missing combination is never said as a missing value", () => {
    const sentence = (text: string) => [say("unavailable", text, 0)];
    expect(codeOf(sentence("Polo básico no viene en M."), combination)).toBe("WRONG_UNAVAILABLE");
    expect(codeOf(sentence("Polo básico no viene en M, o sea Blanco · M."), combination)).toBe("WRONG_UNAVAILABLE");
    expect(codeOf(sentence("Polo básico no viene en esta combinación: Blanco · M."), combination)).toBe("passed");
    expect(codeOf(sentence("Polo básico não vem nesta combinação: Blanco · M."), combination)).toBe("passed");
  });

  test("a value that does not exist is said with its product and no other value", () => {
    const value = content({ unavailable: [{ kind: "value", productId: "p1" as ProductId, attribute: "Talla", value: "XL", product: "Polo básico" }] });
    expect(codeOf([say("unavailable", "Polo básico no viene en XL.", 0)], value)).toBe("passed");
    expect(codeOf([say("unavailable", "No viene en XL.", 0)], value)).toBe("WRONG_UNAVAILABLE");
    expect(codeOf([say("unavailable", "Polo básico no viene en XXL.", 0)], value)).toBe("WRONG_UNAVAILABLE");
  });

  test("a question offers exactly its values, as one list", () => {
    const question = (text: string) => codeOf([say("question", text)], sizes);
    expect(question("¿En qué talla quieres el Polo básico? Hay S, M y L.")).toBe("passed");
    expect(question("Polo básico, talla: S, M e L, ¿cuál quieres?")).toBe("passed");
    expect(question("¿En qué talla quieres el Polo básico? Hay S y M.")).toBe("WRONG_QUESTION");
    expect(question("¿En qué talla quieres el Polo básico? Hay S, M y L y XL.")).toBe("WRONG_QUESTION");
    expect(question("¿En qué talla quieres el Polo básico? Hay XL, S, M y L.")).toBe("WRONG_QUESTION");
    expect(question("¿En qué talla? Hay S, M y L.")).toBe("WRONG_QUESTION");
  });

  test("what is still missing names its product and options", () => {
    const missing = content({ stillMissing: [{ product: "Polo básico", options: ["Talla"] }] });
    expect(codeOf([say("still_missing", "Falta la talla del Polo básico.", 0)], missing)).toBe("passed");
    expect(codeOf([say("still_missing", "Falta algo del Polo básico.", 0)], missing)).toBe("WRONG_STILL_MISSING");
  });

  test("the check rejects a reordered list, an address and a long text", () => {
    const list = (text: string) => codeOf([say("list", text)], products);
    expect(list("¿Cuál quieres? 1. Casaca jean 2. Casaca cuero")).toBe("passed");
    expect(list("¿Cuál quieres? 1. Casaca cuero 2. Casaca jean")).toBe("WRONG_LIST");
    expect(list("¿Cuál quieres? 1. Casaca jean 2. Casaca cuero 3. Otra")).toBe("WRONG_LIST");
    expect(list("¿Cuál quieres? 1. Casaca jean 2. Casaca cuero. Mira www.otra.com")).toBe("FOREIGN_DATA");
    expect(codeOf(replacing("closing", "Escribe a ventas@kira.pe"), complete)).toBe("FOREIGN_DATA");
    expect(codeOf(replacing("closing", "Visita kira.pe"), complete)).toBe("FOREIGN_DATA");
    expect(codeOf(replacing("closing", "a".repeat(81)), complete)).toBe("WRONG_COURTESY");
    expect(codeOf(replacing("link", `${"Revisa tu pedido con calma. ".repeat(25)}{{link}}`), complete)).toBe("TOO_LONG");
  });

  test("the words left are those no name of the sentence covers", () => {
    expect(uncoveredWords([say("change", "2 Polo básico negro M y chompa", 0)], complete)).toBe("y chompa");
  });
});
