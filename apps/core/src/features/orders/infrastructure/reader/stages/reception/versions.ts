import type { PromptRegistry } from "@core/src/features/orders/infrastructure/reader/runtime/stage-version";
import { parseReceptionAnswer, receptionConfirmInstructions, receptionConfirmJsonSchema, renderReceptionInput } from "@core/src/features/orders/infrastructure/reader/stages/reception/reception.v1";

/** The prompt versions of the reception stage, keyed by version («reception-v1»): the second reading of a message that said the buyer has the order. */
export const createReceptionVersions = (maxChars: number): PromptRegistry["reception"] => ({
  "reception-v1": {
    stage: "reception", version: "reception-v1", instructions: receptionConfirmInstructions, schemaName: "reception_answer", jsonSchema: receptionConfirmJsonSchema,
    reasoningEffort: "none", maxOutputTokens: 300,
    renderInput: (input) => renderReceptionInput(input, maxChars),
    parse: parseReceptionAnswer,
  },
});
