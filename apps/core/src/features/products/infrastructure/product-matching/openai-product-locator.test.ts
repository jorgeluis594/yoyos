import OpenAI from "openai";
import { describe, expect, test } from "vitest";
import { createOpenAIProductLocator } from "@core/src/features/products/infrastructure/product-matching/openai-product-locator";
import { productLocatorContract, red, type LocatorReply } from "@core/src/features/products/infrastructure/product-matching/product-locator.contract";

type ResponsesBody = { input: { content: { type: string; text?: string }[] }[]; store?: boolean; text: { format: { type: string; strict: boolean } } };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const completed = (text: string) => json({ id: "resp_1", object: "response", status: "completed", model: "gpt-6-luna", usage: { input_tokens: 800, output_tokens: 40, total_tokens: 840 },
  output: [{ type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }] });

function respond(reply: LocatorReply, signal: AbortSignal | null | undefined): Promise<Response> {
  switch (reply.kind) {
    case "answer": return Promise.resolve(completed(JSON.stringify({ seen: "", askedValues: [], otherMatter: false, ...reply.answer })));
    case "malformed": return Promise.resolve(completed("not json"));
    case "status": return Promise.resolve(json({ error: { message: "failure" } }, reply.status));
    case "network": return Promise.reject(new TypeError("fetch failed"));
    case "timeout": return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
  }
}

describe("createOpenAIProductLocator", () => {
  productLocatorContract((...replies) => {
    let requests = 0;
    let lastText = "";
    const client = new OpenAI({ apiKey: "test-key", fetch: async (url, init) => {
      if (String(url).endsWith("/responses")) {
        const body = JSON.parse(String(init?.body)) as ResponsesBody;
        // Customer images are not kept by the provider, and the answer is a strict JSON schema.
        expect(body.store).toBe(false);
        expect(body.text.format).toMatchObject({ type: "json_schema", strict: true });
        lastText = body.input.flatMap(({ content }) => content).flatMap(({ text }) => text ? [text] : []).join("\n");
      }
      return respond(replies[Math.min(requests++, replies.length - 1)]!, init?.signal);
    } });
    return { locate: createOpenAIProductLocator({ client, model: "gpt-6-luna", timeoutMs: 50, companyId: () => "company" }), requests: () => requests, lastText: () => lastText };
  });

  const image = async () => ({ bytes: new Uint8Array(await (await import("sharp")).default({ create: { width: 8, height: 8, channels: 3, background: "#fff" } }).jpeg().toBuffer()), contentType: "image/jpeg" });
  const counting = (reply: () => Response) => {
    const bodies: Record<string, unknown>[] = [];
    const client = new OpenAI({ apiKey: "test-key", fetch: async (_url, init) => { bodies.push(JSON.parse(String(init?.body))); return reply(); } });
    return { locate: createOpenAIProductLocator({ client, model: "gpt-6-luna", timeoutMs: 50, companyId: () => "company" }), bodies };
  };

  test("asks without reasoning and leaves room for the answer", async () => {
    const adapter = counting(() => completed(JSON.stringify({ kind: "not_product", box: null, tagIds: [], seen: "", askedValues: [], otherMatter: false })));
    await adapter.locate({ image: await image(), caption: null, vocabulary: [red], recentMessages: [] });
    expect(adapter.bodies[0]).toMatchObject({ reasoning: { effort: "none" }, max_output_tokens: 1000 });
  });

  test("does not ask again when the answer was cut by the output limit or refused", async () => {
    const cut = () => json({ id: "resp_1", object: "response", status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, model: "gpt-6-luna",
      usage: { input_tokens: 800, output_tokens: 1000, output_tokens_details: { reasoning_tokens: 1000 }, total_tokens: 1800 }, output: [{ type: "reasoning", id: "rs_1", summary: [] }] });
    const refused = () => json({ id: "resp_1", object: "response", status: "completed", model: "gpt-6-luna", usage: { input_tokens: 800, output_tokens: 5, total_tokens: 805 },
      output: [{ type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "refusal", refusal: "no" }] }] });
    for (const reply of [cut, refused]) {
      const adapter = counting(reply);
      expect(await adapter.locate({ image: await image(), caption: null, vocabulary: [red], recentMessages: [] })).toMatchObject({ success: false, error: { code: "INVALID_LOCATOR_RESPONSE", call: { attempts: 1 } } });
      expect(adapter.bodies).toHaveLength(1);
    }
  });

  test("reports the tokens of the call and their cost", async () => {
    const client = new OpenAI({ apiKey: "test-key", fetch: async (_url, init) => respond({ kind: "answer", answer: { kind: "not_product", box: null, tagIds: [] } }, init?.signal) });
    const locate = createOpenAIProductLocator({ client, model: "gpt-6-luna", timeoutMs: 50, companyId: () => "company" });
    const image = { bytes: new Uint8Array(await (await import("sharp")).default({ create: { width: 8, height: 8, channels: 3, background: "#fff" } }).jpeg().toBuffer()), contentType: "image/jpeg" };
    expect(await locate({ image, caption: null, vocabulary: [red], recentMessages: [] })).toMatchObject({ success: true, data: { call: { step: "locate", usage: { inputTokens: 800, outputTokens: 40 }, costUsd: (800 * 0.1 + 40 * 0.5) / 1_000_000 } } });
  });
});
