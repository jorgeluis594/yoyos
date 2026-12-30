import type { ExtractedRequest } from "@core/src/features/orders/domain/reader/readings";
import { hasPhotoResult } from "@core/src/features/orders/domain/reader/readings";
import { extractionInstructionsV3 } from "@core/src/features/orders/infrastructure/reader/stages/extraction/extraction.v3";
import { extractionConfirmInstructionsV3 } from "@core/src/features/orders/infrastructure/reader/stages/extraction/extraction_confirm.v3";
import { parseExtractionAnswer, parseExtractionAnswerV2, parseExtractionAnswerV3 } from "@core/src/features/orders/infrastructure/reader/stages/extraction/extraction-parser";
import type { PromptRegistry, StageVersion, ExtractionInput } from "@core/src/features/orders/infrastructure/reader/runtime/stage-version";
import { extractionJsonSchema, extractionJsonSchemaV2, extractionJsonSchemaV3 } from "@core/src/features/orders/infrastructure/reader/stages/extraction/extraction-schema";
import { extractionInstructions } from "@core/src/features/orders/infrastructure/reader/stages/extraction/extraction.v1";
import { extractionConfirmInstructions } from "@core/src/features/orders/infrastructure/reader/stages/extraction/extraction_confirm.v1";
import { extractionInstructionsV2 } from "@core/src/features/orders/infrastructure/reader/stages/extraction/extraction.v2";
import { extractionConfirmInstructionsV2 } from "@core/src/features/orders/infrastructure/reader/stages/extraction/extraction_confirm.v2";
import { renderExtractionInput } from "@core/src/features/orders/infrastructure/reader/stages/extraction/render-extraction-input";

/** Same schema, parser, rendering and settings; only the phrasing of the instructions differs between the primary and the confirming reading. */
const extractionVersion = (version: string, instructions: string, maxChars: number): StageVersion<ExtractionInput, readonly ExtractedRequest[]> => ({
  stage: "extraction", version, instructions, schemaName: "extraction_answer", jsonSchema: extractionJsonSchema,
  reasoningEffort: "none", maxOutputTokens: 3000,
  renderInput: (input) => renderExtractionInput(input, maxChars),
  parse: parseExtractionAnswer,
});

/** Version 2: the same stage with the store tags in the input and a `tags` list in each entry of the answer. */
const extractionVersionV2 = (version: string, instructions: string, maxChars: number): StageVersion<ExtractionInput, readonly ExtractedRequest[]> => ({
  ...extractionVersion(version, instructions, maxChars), jsonSchema: extractionJsonSchemaV2,
  renderInput: (input) => renderExtractionInput(input, maxChars, true),
  parse: parseExtractionAnswerV2,
});

/** Version 3: reads what a photo showed; without a photo result, version 2 answers for it. */
const extractionVersionV3 = (version: string, instructions: string, maxChars: number, before: StageVersion<ExtractionInput, readonly ExtractedRequest[]>): StageVersion<ExtractionInput, readonly ExtractedRequest[]> => ({
  ...extractionVersion(version, instructions, maxChars), jsonSchema: extractionJsonSchemaV3,
  renderInput: (input) => renderExtractionInput(input, maxChars, true, true),
  parse: parseExtractionAnswerV3,
  insteadFor: ({ input }) => (hasPhotoResult(input) ? null : before),
});

/**
 * The prompt versions of the extraction stage, keyed by version. A confirming reading names `extraction_confirm-v1` in
 * `READER_EXTRACTION_CONFIRM_PROMPT`; without it, it uses the primary's version.
 */
export const createExtractionVersions = (maxChars: number): PromptRegistry["extraction"] => {
  const primary = extractionVersionV2("extraction-v2", extractionInstructionsV2, maxChars);
  const confirming = extractionVersionV2("extraction_confirm-v2", extractionConfirmInstructionsV2, maxChars);
  return {
    "extraction-v1": extractionVersion("extraction-v1", extractionInstructions, maxChars),
    "extraction_confirm-v1": extractionVersion("extraction_confirm-v1", extractionConfirmInstructions, maxChars),
    "extraction-v2": primary,
    "extraction_confirm-v2": confirming,
    "extraction-v3": extractionVersionV3("extraction-v3", extractionInstructionsV3, maxChars, primary),
    "extraction_confirm-v3": extractionVersionV3("extraction_confirm-v3", extractionConfirmInstructionsV3, maxChars, confirming),
  };
};
