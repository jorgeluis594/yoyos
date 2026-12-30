import type { z } from "zod";
import type { Result } from "@shared/result";
import { messageWords } from "@core/src/shared/domain/message-words";
import type { AddressSpan, ContextMessageRef, IntentReading, Quote, ReadingInput, RequestIntent, RequestRef } from "@core/src/features/orders/domain/reader/readings";
import { intentAnswerSchemaV3 } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent.v3";
import { intentAnswerSchemaV2, purchaseWordKinds, purchaseWordKindsV3, saleInProgressWordKinds, saleInProgressWordKindsV3, type IntentAnswerV2 } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent.v2";
import { intentAnswerSchema } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent.v1";

export { requestKinds } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent.v1";

const purchaseWords: ReadonlySet<string> = new Set([...purchaseWordKinds, ...purchaseWordKindsV3]);
const saleInProgressWords: ReadonlySet<string> = new Set([...purchaseWords, ...saleInProgressWordKinds, ...saleInProgressWordKindsV3]);
/** Amounts in Spanish and Portuguese, without accents. «un», «una», «um» and «uma» are left out: they are mostly articles. */
const amountWords: ReadonlySet<string> = new Set(["uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "docena", "par",
  "dois", "duas", "quatro", "sete", "oito", "nove", "dez", "onze", "doze", "duzia"]);
const statesAnAmount = (text: string): boolean => messageWords(text).some((word) => /^\d/.test(word) || amountWords.has(word));

/** Whether the message has words of a purchase. During a sale an amount is one, also when the model did not list it: it may be about the order. */
const mayBeAPurchase = (answer: z.infer<typeof intentAnswerSchema> | IntentAnswerV2 | z.infer<typeof intentAnswerSchemaV3>, input: ReadingInput): boolean => {
  const saleInProgress = input.items.length > 0 || input.pendings.length > 0;
  const kinds = saleInProgress ? saleInProgressWords : purchaseWords;
  return ("saleWords" in answer && answer.saleWords.some(({ kind }) => kinds.has(kind))) || (saleInProgress && statesAnAmount(input.current.text));
};

const fail = (message: string): Result<never> => ({ success: false, error: { message } });

/**
 * The validated answer as an `IntentReading`, or a failure whose reason never carries model text. Requests are numbered here, in the order
 * given. A request is quoted only from the current message: a context quote would reach no verification. Address spans of masked or unknown messages are
 * dropped, because those messages must not be masked again; the quotes themselves are verified later.
 */
const parseWith = (schema: typeof intentAnswerSchema | typeof intentAnswerSchemaV2 | typeof intentAnswerSchemaV3) => (answer: unknown, input: ReadingInput): Result<IntentReading> => {
  const parsed = schema.safeParse(answer);
  if (!parsed.success) return fail(`The intent answer does not match its schema: ${parsed.error.issues.map(({ path }) => path.join(".") || "answer").join(", ")}`);
  const { outcome, noIntentReason, language, requests, addresses } = parsed.data;
  const unmasked = new Set<string>(["current", ...input.context.filter(({ masked }) => !masked).map(({ ref }) => ref)]);
  const spans: AddressSpan[] = addresses.filter(({ message, text }) => text.length > 0 && unmasked.has(message))
    .map(({ message, text }) => ({ message: message === "current" ? "current" : (message as ContextMessageRef), text }));

  if (outcome === "not_sales") {
    // Silent only on sure ground: next to a request, or with words that tell of one in the message, it stays a possible purchase.
    const sure = requests.length === 0 && !mayBeAPurchase(parsed.data, input);
    return { success: true, data: { kind: sure ? "not_sales" : "unsure", language, addresses: spans } };
  }
  if (outcome !== "requests") {
    if (requests.length > 0) return fail("The intent answer lists requests next to an outcome without requests");
    if (outcome === "unsure") return { success: true, data: { kind: "unsure", language, addresses: spans } };
    return noIntentReason === null ? fail("The intent answer has no reason for no intent")
      : { success: true, data: { kind: "no_intent", reason: noIntentReason, language, addresses: spans } };
  }
  if (requests.length === 0) return fail("The intent answer lists no requests");
  const quoted: RequestIntent[] = [];
  for (const [index, request] of requests.entries()) {
    const quote: Quote = { source: "current", text: request.quote.text };
    quoted.push({ id: `R${index + 1}` as RequestRef, kind: request.kind, quote });
  }
  return { success: true, data: { kind: "requests", requests: quoted, language, addresses: spans } };
};

export const parseIntentAnswer = parseWith(intentAnswerSchema);
/** Version 2: the answer may also be `not_sales`. */
export const parseIntentAnswerV2 = parseWith(intentAnswerSchemaV2);
/** Version 3: the word kinds are named for any option. */
export const parseIntentAnswerV3 = parseWith(intentAnswerSchemaV3);
