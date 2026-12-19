import { err, ok } from "@shared/functional";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";
import type { ChooseAttributeValues, ChooseTaxonomyNode, TaggerError } from "@core/src/features/products/application/tag-product";

export type FakeTaggerScript = Readonly<{
  /** The id to answer at each level, in order of the descent; `other` or an id outside the options are valid scripts. */
  path: readonly string[];
  values?: readonly Readonly<{ attributeId: string; valueIds: readonly string[] }>[];
  /** Fails every level with this code instead of answering. */
  failure?: TaggerError["code"];
}>;

const call = (step: ModelCallSummary["step"]): ModelCallSummary => ({ step, model: "fake", usage: { inputTokens: 100, outputTokens: 1 }, costUsd: 0.00001, durationMs: 1, attempts: 1 });

/** Scripted tagger for tests and local runs without a provider: answers the next id of `path` at each level, whatever the options are. */
export function createFakeProductTagger(script: FakeTaggerScript) {
  let level = 0;
  const chooseTaxonomyNode: ChooseTaxonomyNode = async () => {
    if (script.failure) return err({ code: script.failure, call: null, message: "Scripted failure" });
    const choice = script.path[Math.min(level++, script.path.length - 1)] ?? "other";
    return ok({ choice, call: call("tag_level") });
  };
  const chooseAttributeValues: ChooseAttributeValues = async () => script.failure
    ? err({ code: script.failure, call: null, message: "Scripted failure" })
    : ok({ values: script.values ?? [], call: call("tag_values") });
  return { chooseTaxonomyNode, chooseAttributeValues, levelsAsked: () => level };
}
