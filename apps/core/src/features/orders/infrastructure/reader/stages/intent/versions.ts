import type { PromptRegistry, StageVersion } from "@core/src/features/orders/infrastructure/reader/runtime/stage-version";
import type { IntentReading, ReadingInput } from "@core/src/features/orders/domain/reader/readings";
import { parseIntentAnswer, parseIntentAnswerV2 } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent-parser";
import { intentInstructions, intentJsonSchema } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent.v1";
import { intentInstructionsV2, intentJsonSchemaV2 } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent.v2";
import { renderIntentInput } from "@core/src/features/orders/infrastructure/reader/stages/intent/render-intent-input";

/** `intent-v1` rendering under the stage input budget (technical design 6.8). */
const intentV1 = (maxChars: number): StageVersion<ReadingInput, IntentReading> => ({
  stage: "intent", version: "intent-v1", instructions: intentInstructions, schemaName: "intent_answer", jsonSchema: intentJsonSchema,
  reasoningEffort: "none", maxOutputTokens: 1500,
  renderInput: (input) => renderIntentInput(input, maxChars),
  parse: parseIntentAnswer,
});

/** Version 2: the same stage with what the shop sells in the input and the outcome `not_sales` in the answer. */
const intentV2 = (maxChars: number): StageVersion<ReadingInput, IntentReading> => ({
  ...intentV1(maxChars), version: "intent-v2", instructions: intentInstructionsV2, jsonSchema: intentJsonSchemaV2,
  renderInput: (input) => renderIntentInput(input, maxChars, true),
  parse: parseIntentAnswerV2,
});

/** The prompt versions of the intent stage, keyed by version («intent-v1»). */
export const createIntentVersions = (maxChars: number): PromptRegistry["intent"] => ({ "intent-v1": intentV1(maxChars), "intent-v2": intentV2(maxChars) });
