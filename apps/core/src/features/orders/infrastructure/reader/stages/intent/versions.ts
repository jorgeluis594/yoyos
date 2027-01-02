import type { PromptRegistry, StageVersion } from "@core/src/features/orders/infrastructure/reader/runtime/stage-version";
import type { IntentReading, ReadingInput } from "@core/src/features/orders/domain/reader/readings";
import { hasPhotoResult } from "@core/src/features/orders/domain/reader/readings";
import { intentInstructionsV3, intentJsonSchemaV3 } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent.v3";
import { parseIntentAnswer, parseIntentAnswerV2, parseIntentAnswerV3 } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent-parser";
import { intentInstructions, intentJsonSchema } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent.v1";
import { intentInstructionsV2, intentJsonSchemaV2 } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent.v2";
import { shopKinds } from "@core/src/features/orders/infrastructure/reader/stages/intent/shop-kinds";
import { withInvoiceRequest } from "@core/src/features/orders/infrastructure/reader/stages/intent/invoice-request.v1";
import { withReception } from "@core/src/features/orders/infrastructure/reader/stages/intent/reception.v1";
import { withReplyFacts } from "@core/src/features/orders/infrastructure/reader/stages/intent/reply-facts.v1";
import { withTakingData } from "@core/src/features/orders/infrastructure/reader/stages/intent/taking-data.v1";
import { renderIntentInput } from "@core/src/features/orders/infrastructure/reader/stages/intent/render-intent-input";

/** `intent-v1` rendering under the stage input budget (technical design 6.8). */
const intentV1 = (maxChars: number): StageVersion<ReadingInput, IntentReading> => ({
  stage: "intent", version: "intent-v1", instructions: intentInstructions, schemaName: "intent_answer", jsonSchema: intentJsonSchema,
  reasoningEffort: "none", maxOutputTokens: 1500,
  renderInput: (input) => renderIntentInput(input, maxChars),
  parse: parseIntentAnswer,
});

/** Only earlier messages can show another matter, and only what the shop sells tells it from a purchase. Without either, `not_sales` is not an answer. */
const canBeNotSales = (input: ReadingInput): boolean => input.context.length > 0 && shopKinds(input).length > 0;

/** Version 2: the same stage with what the shop sells in the input and the outcome `not_sales` in the answer; version 1 reads the inputs where that is no answer. */
const intentV2 = (maxChars: number): StageVersion<ReadingInput, IntentReading> => {
  const v1 = intentV1(maxChars);
  return {
    ...v1, version: "intent-v2", instructions: intentInstructionsV2, jsonSchema: intentJsonSchemaV2,
    // An order of many lines lists its words in saleWords besides its requests.
    maxOutputTokens: 3000,
    renderInput: (input) => renderIntentInput(input, maxChars, true),
    parse: parseIntentAnswerV2,
    insteadFor: (input) => (canBeNotSales(input) ? null : v1),
  };
};

/** Version 3: reads what a photo showed; without a photo result, the version that read the input before answers for it. */
const intentV3 = (maxChars: number): StageVersion<ReadingInput, IntentReading> => {
  const v2 = intentV2(maxChars);
  return {
    ...v2, version: "intent-v3", instructions: intentInstructionsV3, jsonSchema: intentJsonSchemaV3,
    renderInput: (input) => renderIntentInput(input, maxChars, true, true),
    parse: parseIntentAnswerV3,
    insteadFor: (input) => (hasPhotoResult(input) ? null : v2.insteadFor?.(input) ?? v2),
  };
};

/**
 * With a reply context, an order that waits for delivery, automatic issue on or a taking, the version that would read the input gives way to
 * its variant with those blocks.
 */
const withBlocks = (version: StageVersion<ReadingInput, IntentReading>): StageVersion<ReadingInput, IntentReading> => ({
  ...version,
  insteadFor: (input) => {
    const other = version.insteadFor?.(input) ?? null;
    if (!input.reply && !input.awaitsDelivery && !input.asksInvoice && !input.taking) return other;
    const replying = input.reply ? withReplyFacts(other ?? version) : other ?? version;
    const receiving = input.awaitsDelivery ? withReception(replying) : replying;
    const invoicing = input.asksInvoice ? withInvoiceRequest(receiving) : receiving;
    return input.taking ? withTakingData(invoicing) : invoicing;
  },
});

/** The prompt versions of the intent stage, keyed by version («intent-v1»). */
export const createIntentVersions = (maxChars: number): PromptRegistry["intent"] =>
  ({ "intent-v1": withBlocks(intentV1(maxChars)), "intent-v2": withBlocks(intentV2(maxChars)), "intent-v3": withBlocks(intentV3(maxChars)) });
