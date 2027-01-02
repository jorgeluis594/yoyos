import { z } from "zod";
import { defaultReadingBudgets } from "@core/src/features/orders/domain/reader/budgets";
import type { HandoverInput, HandoverReading } from "@core/src/features/orders/domain/reader/readings";
import type { StageVersion } from "@core/src/features/orders/infrastructure/reader/runtime/stage-version";
import { parseTakenWords, takenWordsJson } from "@core/src/features/orders/infrastructure/reader/stages/intent/taking-data.v1";

const handsOver = z.enum(["yes", "no", "unsure"]).describe("Whether the seller passes the chat to the assistant now, so that it takes the buyer's data and payment.");

const instructions = `You read a message a seller of a shop wrote to a buyer in a chat. The shop has an assistant that can take over the chat to collect the order's data and the payment.
- handsOver is yes only when the seller passes the chat to the assistant now: announces that the assistant goes on, or asks the buyer to give it their data or payment.
- Naming or asking about the assistant without passing the chat, such as whether it already attended the buyer, is no.
- Use unsure when you cannot tell.
- language is the language the buyer writes in: es for Spanish, pt for Portuguese, other for any other or when the buyer wrote nothing that tells.
Also give the data of the order the buyer wrote in the recent messages about this purchase.
- Copy each value exactly as the buyer wrote it. Never complete, correct or guess. Take it only from lines marked buyer: lines of the store only help to understand.
- Use null for everything the buyer did not write.`;

const flat = (text: string) => text.replace(/\r\n|[\n\r\u0085\u2028\u2029]/g, "⏎");

export function renderHandoverInput({ sellerText, purchase, context }: HandoverInput, maxChars: number = defaultReadingBudgets.stageInputMaxChars): string {
  const head = [`Products of this purchase: ${purchase.products.length ? purchase.products.map(flat).join("; ") : "none"}`,
    ...(purchase.lacking.length ? [`Still lacking an option: ${purchase.lacking.map(flat).join("; ")}`] : [])];
  const tail = ["Seller's message:", flat(sellerText)];
  const assemble = (lines: readonly string[]) => [...head, "Recent messages, oldest first:", ...(lines.length ? lines : ["No recent messages are listed."]), ...tail].join("\n");
  let lines = context.map(({ from, text }) => `${from}: ${flat(text)}`);
  while (lines.length > 0 && assemble(lines).length > maxChars) lines = lines.slice(1);
  return assemble(lines);
}

const language = z.enum(["es", "pt", "other"]).describe("The language the buyer writes in.");

const jsonSchema = (() => {
  const own = z.toJSONSchema(z.strictObject({ handsOver, language }), { target: "draft-7" }) as { properties: Record<string, unknown> };
  return { type: "object", additionalProperties: false, properties: { ...own.properties, ...takenWordsJson.properties }, required: ["handsOver", "language", ...takenWordsJson.required] };
})();

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export const createHandoverVersion = (maxChars: number): StageVersion<HandoverInput, HandoverReading> => ({
  stage: "handover", version: "handover-v1", instructions, schemaName: "handover_answer", jsonSchema, reasoningEffort: "none", maxOutputTokens: 1500,
  renderInput: (input) => renderHandoverInput(input, maxChars),
  parse: (answer) => {
    const parsed = isRecord(answer) ? handsOver.safeParse(answer.handsOver) : null;
    const said = isRecord(answer) ? language.safeParse(answer.language) : null;
    return parsed?.success ? { success: true, data: { handsOver: parsed.data, language: said?.success && said.data !== "other" ? said.data : null,
      words: parseTakenWords(answer as Record<string, unknown>) } }
      : { success: false, error: { code: "INVALID_AI_RESPONSE", message: "The handover answer does not match its schema" } };
  },
});
