import OpenAI from "openai";
import sharp from "sharp";
import { describe, expect, test } from "vitest";
import { createOpenAIProductChooser } from "@core/src/features/products/infrastructure/product-matching/openai-product-chooser";
import { productChooserContract, type ProviderReply } from "@core/src/features/products/infrastructure/product-matching/product-chooser.contract";

type DecisionBody = { input: { content: { type: string }[] }[]; questions: { name: string }[] };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function respond(reply: ProviderReply, signal: AbortSignal | null | undefined, questions: readonly { name: string }[]): Promise<Response> {
  switch (reply.kind) {
    case "choice": return Promise.resolve(json({ model: "gpt-6-luna", usage: { input_tokens: 900, output_tokens: 1 },
      answers: [{ type: "choice", name: "product", choice: reply.choice, confidence: reply.confidence, probabilities: [] },
        ...questions.filter(({ name }) => name.startsWith("could_be_")).map(({ name }) => ({ type: "predicate", name, probability: reply.couldBe?.[name.slice(-1)] ?? 0 }))] }));
    case "malformed": return Promise.resolve(json({ model: "gpt-6-luna", answers: [{ type: "refusal", name: "product" }] }));
    case "status": return Promise.resolve(json({ error: { message: "failure" } }, reply.status));
    case "network": return Promise.reject(new TypeError("fetch failed"));
    case "timeout": return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
  }
}

describe("createOpenAIProductChooser", () => {
  productChooserContract((...replies) => {
    const sent: number[] = [];
    let requests = 0;
    const client = new OpenAI({ apiKey: "test-key", fetch: async (url, init) => {
      let questions: DecisionBody["questions"] = [];
      if (String(url).endsWith("/decisions")) {
        const body = JSON.parse(String(init?.body)) as DecisionBody;
        // Decisions has no store flag and keeps no response state; pin the body so no retention option slips in (docs/image-product-search.md).
        expect(Object.keys(body).sort()).toEqual(["input", "model", "questions"]);
        sent.push(body.input.flatMap(({ content }) => content).filter(({ type }) => type === "input_image").length);
        questions = body.questions;
      }
      return respond(replies[Math.min(requests++, replies.length - 1)]!, init?.signal, questions);
    } });
    return { choose: createOpenAIProductChooser({ client, model: "gpt-6-luna", timeoutMs: 50, companyId: () => "company" }), sentImages: () => sent.slice(-1), requests: () => requests };
  });

  test("a doubt option taking probability does not lower the confidence of the chosen candidate", async () => {
    const answer = { model: "gpt-6-luna", usage: { input_tokens: 10, output_tokens: 1 }, answers: [{ type: "choice", name: "product", choice: "A", confidence: 0.45,
      probabilities: [{ value: "A", probability: 0.45 }, { value: "between", probability: 0.45 }, { value: "none", probability: 0.1 }] }, { type: "predicate", name: "could_be_A", probability: 0.9 }] };
    const client = new OpenAI({ apiKey: "test-key", fetch: async () => json(answer) });
    const choose = createOpenAIProductChooser({ client, model: "gpt-6-luna", timeoutMs: 50, companyId: () => "company" });
    const image = { bytes: new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: "#fff" } }).jpeg().toBuffer()), contentType: "image/jpeg" };
    const result = await choose({ whole: image, crop: image, brightened: null, caption: null, candidates: [{ productId: "product-a" as never, image }] });
    expect(result).toMatchObject({ success: true, data: { choice: { kind: "product", confidence: expect.closeTo(0.818, 2) } } });
  });

  test("reports the tokens the provider says the choice used, and their cost", async () => {
    const client = new OpenAI({ apiKey: "test-key", fetch: async (_url, init) => respond({ kind: "choice", choice: "A", confidence: 0.9 }, init?.signal, []) });
    const choose = createOpenAIProductChooser({ client, model: "gpt-6-luna", timeoutMs: 50, companyId: () => "company" });
    const image = { bytes: new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: "#fff" } }).jpeg().toBuffer()), contentType: "image/jpeg" };
    const result = await choose({ whole: image, crop: image, brightened: null, caption: null, candidates: [{ productId: "product-a" as never, image }] });
    expect(result).toMatchObject({ success: true, data: { call: { step: "choose", model: "gpt-6-luna", usage: { inputTokens: 900, outputTokens: 1 }, costUsd: (900 * 0.1 + 0.5) / 1_000_000 } } });
  });
});
