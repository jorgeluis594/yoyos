import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { composeReplyText, type ComposeReplyTextDependencies, type ComposeReplyTextInput, type WriteReply, type WriterInput } from "@core/src/features/automatic-replies/application/write-reply";
import type { BuyerReplyId } from "@core/src/features/automatic-replies/application/reply-sender";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";

const line = { variantId: "v1" as VariantId, product: "Polo básico", values: ["M"], quantity: 1 };
const input: ComposeReplyTextInput = {
  companyId: "c1" as CompanyId, replyId: "r1" as BuyerReplyId, recentChat: [], buyerText: "quiero un polo M",
  content: { language: "es", changes: [{ ...line, kind: "added" }], unavailable: [], stillMissing: [], question: null,
    complete: { orderId: "o1" as OrderId, lines: [line], total: { amount: 35, currency: "PEN" }, link: "https://x.test/c" } },
};
const sentences = [
  { about: "change", position: 0, text: "Listo, 1 Polo básico M." },
  { about: "total", position: null, text: "{{total}}" },
  { about: "link", position: null, text: "Confirma aquí: {{link}}" },
] as const;
const writer: WriteReply = async () => ok({ sentences, model: "gpt-6-luna", usage: null, costUsd: null });
const deps = (overrides: Partial<ComposeReplyTextDependencies> = {}): ComposeReplyTextDependencies =>
  ({ writeReply: writer, findCatalogNames: async () => ok([]), fallbackText: () => "fixed", formatAmount: ({ amount }) => `S/ ${amount.toFixed(2)}`, ...overrides });
const compose = (overrides: Partial<ComposeReplyTextDependencies> = {}) => composeReplyText(input, deps(overrides), new AbortController().signal);

describe("composeReplyText", () => {
  test("gives the AI's text once it passes, and tells the writer only that there is a total and a link", async () => {
    let received: WriterInput | undefined;

    const reply = await compose({ writeReply: async (given, signal) => { received = given; return writer(given, signal); } });

    expect(reply).toEqual({ writtenBy: "ai", text: "Listo, 1 Polo básico M. Total: S/ 35.00. Confirma aquí: https://x.test/c" });
    expect(received?.content.complete).toBe(true);
  });

  test.each<[string, Partial<ComposeReplyTextDependencies>]>([
    ["the writer fails", { writeReply: async () => err({ code: "DEADLINE_EXCEEDED", message: "late" }) }],
    ["the text does not pass", { writeReply: async () => ok({ sentences: sentences.slice(1), model: "gpt-6-luna", usage: null, costUsd: null }) }],
    ["the catalog cannot be read", { findCatalogNames: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) }],
  ])("gives the fixed text when %s", async (_, overrides) => {
    expect(await compose(overrides)).toEqual({ writtenBy: "fixed", text: "fixed" });
  });
});
