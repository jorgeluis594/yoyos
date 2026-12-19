import OpenAI from "openai";
import { describe, expect, test } from "vitest";
import { createOpenAIProductTagger, OPENAI_MAX_CHOICES } from "@core/src/features/products/infrastructure/product-tagging/openai-product-tagger";
import { attributesToAsk, optionsAt } from "@core/src/features/products/domain/tagging-levels";
import { buildLevelPrompt, buildValuesPrompt } from "@core/src/features/products/infrastructure/product-tagging/product-tagger";
import { loadTaxonomy } from "@core/src/features/products/infrastructure/product-tagging/taxonomy";
import { productTaggerContract, type ProviderReply } from "@core/src/features/products/infrastructure/product-tagging/product-tagger.contract";

type DecisionBody = { input: { content: { type: string }[] }[]; questions: { name: string; choices: { value: string }[] }[] };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function respond(reply: ProviderReply, signal: AbortSignal | null | undefined): Promise<Response> {
  switch (reply.kind) {
    case "answers": return Promise.resolve(json({ model: "gpt-6-luna", usage: { input_tokens: 900, output_tokens: 2 },
      answers: Object.entries(reply.answers).map(([name, choice]) => ({ type: "choice", name, choice, confidence: 0.9, probabilities: [] })) }));
    case "malformed": return Promise.resolve(json({ model: "gpt-6-luna", answers: [{ type: "refusal", name: "category" }] }));
    case "status": return Promise.resolve(json({ error: { message: "failure" } }, reply.status));
    case "network": return Promise.reject(new TypeError("fetch failed"));
    case "timeout": return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
  }
}

describe("createOpenAIProductTagger", () => {
  productTaggerContract((replies) => {
    const sent: number[] = [];
    let requests = 0;
    const client = new OpenAI({ apiKey: "test-key", fetch: async (url, init) => {
      if (String(url).endsWith("/decisions")) {
        const body = JSON.parse(String(init?.body)) as DecisionBody;
        // Decisions has no store flag and keeps no response state; pin the body so no retention option slips in.
        expect(Object.keys(body).sort()).toEqual(["input", "model", "questions"]);
        sent.push(body.input.flatMap(({ content }) => content).filter(({ type }) => type === "input_image").length);
      }
      return respond(replies[Math.min(requests++, replies.length - 1)]!, init?.signal);
    } });
    return { ...createOpenAIProductTagger({ client, model: "gpt-6-luna", timeoutMs: 50, companyId: () => "company" }), requests: () => requests, sentImages: () => sent };
  });

  test("reports the tokens and the cost the provider says the level used", async () => {
    const client = new OpenAI({ apiKey: "test-key", fetch: async (_url, init) => respond({ kind: "answers", answers: { category: "other" } }, init?.signal) });
    const { chooseTaxonomyNode } = createOpenAIProductTagger({ client, model: "gpt-6-luna", timeoutMs: 50, companyId: () => "company" });
    const result = await chooseTaxonomyNode({ name: "x", photos: [] }, [{ id: "aa" as never, label: "Ropa" }], new AbortController().signal);
    expect(result).toMatchObject({ success: true, data: { call: { usage: { inputTokens: 900, outputTokens: 2 }, costUsd: (900 * 0.1 + 2 * 0.5) / 1_000_000 } } });
  });

  test("every level and attribute question of the real taxonomy stays within the provider's choice limit", async () => {
    const taxonomy = loadTaxonomy();
    const subject = { name: "x", photos: [] };
    for (const node of [null, ...taxonomy.nodes.keys()]) {
      const prompt = await buildLevelPrompt(subject, optionsAt(taxonomy, node, OPENAI_MAX_CHOICES - 5).options);
      if (!prompt.success) throw new Error(`level ${node}: ${prompt.error.message}`);
      expect(prompt.data.questions).toHaveLength(1);
      expect(prompt.data.questions[0]!.choices.length).toBeLessThanOrEqual(OPENAI_MAX_CHOICES);
    }
    for (const [id, node] of taxonomy.nodes) {
      const attributes = attributesToAsk(taxonomy, id, OPENAI_MAX_CHOICES - 1);
      if (!attributes.length) continue;
      const prompt = await buildValuesPrompt(subject, { id, label: node.label }, attributes);
      if (!prompt.success) throw new Error(`values ${id}: ${prompt.error.message}`);
      expect(prompt.data.questions.length).toBeLessThanOrEqual(200);
      for (const question of prompt.data.questions) expect(question.choices.length).toBeLessThanOrEqual(OPENAI_MAX_CHOICES);
    }
  }, 60_000);
});
