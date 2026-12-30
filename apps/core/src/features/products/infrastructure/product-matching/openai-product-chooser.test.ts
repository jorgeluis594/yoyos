import OpenAI from "openai";
import sharp from "sharp";
import { describe, expect, test } from "vitest";
import { createOpenAIProductChooser } from "@core/src/features/products/infrastructure/product-matching/openai-product-chooser";
import { productChooserContract, type ProviderReply } from "@core/src/features/products/infrastructure/product-matching/product-chooser.contract";

type ResponsesBody = { input: { content: { type: string }[] }[]; store?: boolean; text: { format: { type: string; strict: boolean } } };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const completed = (text: string) => json({ id: "resp_1", object: "response", status: "completed", model: "gpt-6-luna", usage: { input_tokens: 900, output_tokens: 1, total_tokens: 901 },
  output: [{ type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }] });

function respond(reply: ProviderReply, signal: AbortSignal | null | undefined): Promise<Response> {
  switch (reply.kind) {
    case "choice": return Promise.resolve(completed(JSON.stringify({ choice: reply.choice, confidence: reply.confidence, couldBe: reply.couldBe ?? {}, sameModel: reply.sameModel ?? {}, shows: { 0: [], ...reply.shows } })));
    case "malformed": return Promise.resolve(completed("not json"));
    case "status": return Promise.resolve(json({ error: { message: "failure" } }, reply.status));
    case "network": return Promise.reject(new TypeError("fetch failed"));
    case "timeout": return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
  }
}

const image = async () => ({ bytes: new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: "#fff" } }).jpeg().toBuffer()), contentType: "image/jpeg" });
const oneCandidate = async () => { const picture = await image(); return { whole: picture, crop: picture, brightened: null, caption: null, askedValues: [], candidates: [{ productId: "product-a" as never, image: picture }] }; };
const counting = (reply: () => Response) => {
  const bodies: Record<string, unknown>[] = [];
  const client = new OpenAI({ apiKey: "test-key", fetch: async (_url, init) => { bodies.push(JSON.parse(String(init?.body))); return reply(); } });
  return { choose: createOpenAIProductChooser({ client, model: "gpt-6-luna", timeoutMs: 50, companyId: () => "company" }), bodies };
};

describe("createOpenAIProductChooser", () => {
  productChooserContract((...replies) => {
    const sent: number[] = [];
    let requests = 0;
    const client = new OpenAI({ apiKey: "test-key", fetch: async (url, init) => {
      if (String(url).endsWith("/responses")) {
        const body = JSON.parse(String(init?.body)) as ResponsesBody;
        // Customer images are not kept by the provider, and the answer is a strict JSON schema.
        expect(body.store).toBe(false);
        expect(body.text.format).toMatchObject({ type: "json_schema", strict: true });
        sent.push(body.input.flatMap(({ content }) => content).filter(({ type }) => type === "input_image").length);
      }
      return respond(replies[Math.min(requests++, replies.length - 1)]!, init?.signal);
    } });
    return { choose: createOpenAIProductChooser({ client, model: "gpt-6-luna", timeoutMs: 50, companyId: () => "company" }), sentImages: () => sent.slice(-1), requests: () => requests };
  });

  test("asks with low reasoning, room for the answer and a couldBe probability for every candidate", async () => {
    const adapter = counting(() => completed(JSON.stringify({ choice: "A", confidence: 0.9, couldBe: { A: 0.9 }, sameModel: {}, shows: {} })));
    await adapter.choose(await oneCandidate());
    expect(adapter.bodies[0]).toMatchObject({ reasoning: { effort: "low" }, max_output_tokens: 1500,
      text: { format: { schema: { properties: { choice: { enum: ["A", "between", "none"] }, couldBe: { required: ["A"] } } } } } });
  });

  test("asks for each value which candidates show it, and nothing about values when the caption asks for none", async () => {
    const adapter = counting(() => completed(JSON.stringify({ choice: "A", confidence: 0.9, couldBe: { A: 0.9 }, sameModel: { A: 1 }, shows: {} })));
    const input = await oneCandidate();
    await adapter.choose(input);
    await adapter.choose({ ...input, askedValues: [{ attribute: "sabor", value: "fresa", inPhoto: "no" }, { attribute: "tamaño", value: "familiar", inPhoto: "unknown" }] });
    const schemas = adapter.bodies.map((body) => (body as { text: { format: { schema: { required: string[]; properties: { shows?: object } } } } }).text.format.schema);
    expect(schemas[0]!.required).not.toContain("shows");
    expect(schemas[0]!.properties.shows).toBeUndefined();
    expect(schemas[1]!.required).toContain("shows");
    expect(schemas[1]!.properties.shows).toMatchObject({ required: ["0", "1"], properties: { 0: { items: { enum: ["A"] } } } });
  });

  test("does not ask again when the answer was cut by the output limit or refused", async () => {
    const cut = () => json({ id: "resp_1", object: "response", status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, model: "gpt-6-luna",
      usage: { input_tokens: 900, output_tokens: 1500, output_tokens_details: { reasoning_tokens: 1500 }, total_tokens: 2400 }, output: [{ type: "reasoning", id: "rs_1", summary: [] }] });
    const refused = () => json({ id: "resp_1", object: "response", status: "completed", model: "gpt-6-luna", usage: { input_tokens: 900, output_tokens: 5, total_tokens: 905 },
      output: [{ type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "refusal", refusal: "no" }] }] });
    for (const reply of [cut, refused]) {
      const adapter = counting(reply);
      expect(await adapter.choose(await oneCandidate())).toMatchObject({ success: false, error: { code: "INVALID_MATCHER_RESPONSE", call: { attempts: 1 } } });
      expect(adapter.bodies).toHaveLength(1);
    }
  });

  test("reports the tokens the provider says the choice used, and their cost", async () => {
    const adapter = counting(() => completed(JSON.stringify({ choice: "A", confidence: 0.9, couldBe: { A: 0.9 }, sameModel: {}, shows: {} })));
    expect(await adapter.choose(await oneCandidate())).toMatchObject({ success: true,
      data: { call: { step: "choose", model: "gpt-6-luna", usage: { inputTokens: 900, outputTokens: 1 }, costUsd: (900 * 0.1 + 0.5) / 1_000_000 } } });
  });
});
