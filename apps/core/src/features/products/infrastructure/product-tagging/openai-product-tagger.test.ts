import OpenAI from "openai";
import { describe, expect, test } from "vitest";
import { createOpenAIProductTagger } from "@core/src/features/products/infrastructure/product-tagging/openai-product-tagger";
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
});
