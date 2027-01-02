import { describe, expect, test } from "vitest";
import type { CompanyId } from "@shared/identity";
import { composeTakingText } from "@core/src/features/automatic-replies/application/taking/compose-taking-text";
import type { WrittenDraft } from "@core/src/features/automatic-replies/application/write-reply";
import type { BuyerReplyId } from "@core/src/features/automatic-replies/application/reply-sender";
import type { TakingContent } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import { takingHead, takingMessage, takingTail, takingText } from "@core/src/features/automatic-replies/presentation/taking-texts";
import type { VariantId } from "@core/src/features/products/domain/product";
import { formatAmount } from "@core/src/shared/presentation/format-amount";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const content: TakingContent = {
  language: "es", products: [{ variantId: "variant" as VariantId, product: "Polo básico", values: ["Negro", "M"], quantity: 1 }],
  stillMissing: [], question: null, missing: [], methods: [], subtotal: money(35), discount: null,
  delivery: { method: "home", cost: money(8), paidAtDestination: false, extraFee: null }, total: money(43),
  paymentMethods: [{ kind: "wallet", provider: "Yape", holder: "Kira Store", phone: "999111222" }], list: null, destination: null, dispatch: null,
};

const compose = (text: string) => composeTakingText({ companyId: "company" as CompanyId, replyId: "reply" as BuyerReplyId, content, purpose: "total", recentChat: [], buyerText: "" }, {
  writeReply: async () => ({ success: true, data: { sentences: [{ about: "change", position: 0, text }], model: "model", usage: null, costUsd: null } satisfies WrittenDraft }),
  findCatalogTerms: async () => ({ success: true, data: { productNames: [], values: [] } }),
  formatAmount,
  texts: { head: takingHead, tail: takingTail, text: takingText, message: takingMessage },
}, new AbortController().signal);

describe("the text of a taking message", () => {
  test("the AI words the order and code writes the amounts and the payment", async () => {
    const written = await compose("Te separé 1 Polo básico Negro M.");
    expect(written.writtenBy).toBe("ai");
    expect(written.text.replace(/\s/g, " ")).toBe("Te separé 1 Polo básico Negro M. Envío: S/ 8.00. Total a pagar ahora: S/ 43.00. " +
      "Paga por Yape al 999111222, a nombre de Kira Store y envíame la captura por aquí.");
  });

  test.each([
    ["another total", "Te separé 1 Polo básico Negro M por S/ 10.00."],
    ["an account", "Te separé 1 Polo básico Negro M, paga al 987654321."],
    ["an agency or holder", "Te separé 1 Polo básico Negro M para Kira Store."],
  ])("a draft with %s is refused", async (_, text) => {
    const written = await compose(text);
    expect(written.writtenBy).toBe("fixed");
    expect(written.text).toMatch(/^Tu pedido: /);
  });
});
