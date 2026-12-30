import type { PromptRegistry, ResolutionInput } from "@core/src/features/orders/infrastructure/reader/runtime/stage-version";
import { parseResolution, resolutionFallback } from "@core/src/features/orders/infrastructure/reader/stages/resolution/resolution-parser";
import { planResolution } from "@core/src/features/orders/infrastructure/reader/stages/resolution/resolution-plan";
import { resolutionInstructionsV3, resolutionJsonSchemaV3 } from "@core/src/features/orders/infrastructure/reader/stages/resolution/resolution.v3";
import { resolutionInstructionsV2 } from "@core/src/features/orders/infrastructure/reader/stages/resolution/resolution.v2";
import { resolutionInstructions, resolutionJsonSchema, type ResolutionVersion } from "@core/src/features/orders/infrastructure/reader/stages/resolution/resolution.v1";

/** `resolution-v1` with the stage input budget it renders and parses under (technical design 6.8). */
export function createResolutionV1(maxChars: number): ResolutionVersion {
  return {
    stage: "resolution", version: "resolution-v1", instructions: resolutionInstructions, schemaName: "resolution_answer", jsonSchema: resolutionJsonSchema,
    reasoningEffort: "low", maxOutputTokens: 1500,
    renderInput: (input: ResolutionInput) => planResolution(input, maxChars).text,
    parse: (answer, input) => parseResolution(answer, input, maxChars),
    fallback: (input, lastAnswer) => resolutionFallback(lastAnswer, input, maxChars),
  };
}

/** `resolution-v2`: the same stage showing each candidate's tags next to its name. */
export function createResolutionV2(maxChars: number): ResolutionVersion {
  return {
    ...createResolutionV1(maxChars), version: "resolution-v2", instructions: resolutionInstructionsV2,
    renderInput: (input: ResolutionInput) => planResolution(input, maxChars, true).text,
    parse: (answer, input) => parseResolution(answer, input, maxChars, { withTags: true }),
    fallback: (input, lastAnswer) => resolutionFallback(lastAnswer, input, maxChars, { withTags: true }),
  };
}

/** `resolution-v3`: says which option each unmatched value is of. Without a photo result, version 2 answers for it. */
export function createResolutionV3(maxChars: number): ResolutionVersion {
  const v2 = createResolutionV2(maxChars);
  const reads = { withTags: true, withAttribute: true };
  return {
    ...v2, version: "resolution-v3", instructions: resolutionInstructionsV3, jsonSchema: resolutionJsonSchemaV3,
    parse: (answer, input) => parseResolution(answer, input, maxChars, reads),
    fallback: (input, lastAnswer) => resolutionFallback(lastAnswer, input, maxChars, reads),
    insteadFor: (input) => (input.photoResult ? null : v2),
  };
}

/** The prompt versions of the resolution stage, keyed by version («resolution-v1»). */
export const createResolutionVersions = (maxChars: number): PromptRegistry["resolution"] => ({ "resolution-v1": createResolutionV1(maxChars), "resolution-v2": createResolutionV2(maxChars), "resolution-v3": createResolutionV3(maxChars) });
