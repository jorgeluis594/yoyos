/** The types of the prompt registry. They live apart from it so that the `versions.ts` files, which the registry imports, can use them without a cycle. */
import type { Result } from "@shared/result";
import type { ExtractedRequest, HandoverInput, HandoverReading, IntentReading, ProductMention, ProductResolution, ReaderStage, ReadingInput, RequestIntent } from "@core/src/features/orders/domain/reader/readings";
import type { Reception } from "@core/src/features/orders/domain/reception";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";
import type { ReasoningEffort } from "@core/src/shared/infrastructure/structured-model/structured-model";

export type ExtractionInput = Readonly<{ input: ReadingInput; intents: readonly RequestIntent[] }>;
/** `photoResult`: the message or its context had what a photo search answered (`hasPhotoResult` of the reading input). */
export type ResolutionInput = Readonly<{ mentions: readonly ProductMention[]; candidates: readonly ProductForReading[]; photoResult: boolean }>;
/** What each stage takes and gives. */
export type StageIO = Readonly<{
  intent: Readonly<{ input: ReadingInput; output: IntentReading }>;
  extraction: Readonly<{ input: ExtractionInput; output: readonly ExtractedRequest[] }>;
  resolution: Readonly<{ input: ResolutionInput; output: readonly ProductResolution[] }>;
  handover: Readonly<{ input: HandoverInput; output: HandoverReading }>;
  reception: Readonly<{ input: ReadingInput; output: Reception }>;
}>;

/**
 * One prompt version of one stage: its fixed instructions, strict schema and settings, the rendering of its input and the parser of its
 * answer. The reasoning effort and the output limit belong to the version. `parse` fails with a reason that never carries model text.
 */
export type StageVersion<Input, Output> = Readonly<{
  stage: ReaderStage; version: string; instructions: string; schemaName: string; jsonSchema: Readonly<Record<string, unknown>>;
  reasoningEffort: ReasoningEffort; maxOutputTokens: number;
  renderInput: (input: Input) => string;
  parse: (answer: unknown, input: Input) => Result<Output>;
  /**
   * What the stage gives when the answer is still invalid after its one retry (null: the stage fails as INVALID_AI_RESPONSE).
   * `lastAnswer` is the JSON of the last attempt, or `undefined` when that attempt was not valid JSON.
   */
  fallback?: (input: Input, lastAnswer: unknown) => Output | null;
  /** Another version that reads this input in its place, for an input where what this one adds does not apply (null: this one reads it). The call is recorded under the one that ran. */
  insteadFor?: (input: Input) => StageVersion<Input, Output> | null;
}>;

/** The versions of every stage, keyed by prompt version («intent-v1»). Each stage's `versions.ts` fills its own map. */
export type PromptRegistry = Readonly<{ [S in ReaderStage]: Readonly<Record<string, StageVersion<StageIO[S]["input"], StageIO[S]["output"]>>> }>;
