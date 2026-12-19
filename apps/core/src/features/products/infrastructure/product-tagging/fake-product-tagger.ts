import { err, ok } from "@shared/functional";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";
import type { ChooseAttributeValues, ChooseTaxonomyNode, TaggerError } from "@core/src/features/products/application/tag-product";

export type FakeTaggerScript = Readonly<{
  /** Taxonomy ids on the way to the category, shallowest first: at each level the deepest of them that is offered is chosen, `other` when none is offered. */
  target?: readonly string[];
  values?: readonly Readonly<{ attributeId: string; valueIds: readonly string[] }>[];
  /** Answers an id no level offers, at every level. */
  invalid?: boolean;
  /** Fails every level with this code instead of answering. */
  failure?: TaggerError["code"];
  /** Runs once the level is asked and before it answers, to let a test change the product mid-flight. */
  beforeAnswer?: () => Promise<void>;
}>;

const call = (step: ModelCallSummary["step"]): ModelCallSummary => ({ step, model: "fake", usage: { inputTokens: 100, outputTokens: 1 }, costUsd: 0.00001, durationMs: 1, attempts: 1 });

/** Scripted tagger for tests and local runs without a provider; the script may be replaced between calls. */
export function createFakeProductTagger(initial: FakeTaggerScript) {
  let script = initial;
  const asked = { levels: 0, values: 0 };
  const chooseTaxonomyNode: ChooseTaxonomyNode = async (_subject, options) => {
    asked.levels++;
    await script.beforeAnswer?.();
    if (script.failure) return err({ code: script.failure, call: null, message: "Scripted failure" });
    if (script.invalid) return ok({ choice: "zz-invalid", call: call("tag_level") });
    return ok({ choice: [...script.target ?? []].reverse().find((id) => options.some((option) => option.id === id)) ?? "other", call: call("tag_level") });
  };
  const chooseAttributeValues: ChooseAttributeValues = async () => {
    asked.values++;
    return script.failure ? err({ code: script.failure, call: null, message: "Scripted failure" }) : ok({ values: script.values ?? [], call: call("tag_values") });
  };
  return { chooseTaxonomyNode, chooseAttributeValues, asked, script: (next: FakeTaggerScript) => { script = next; } };
}
