import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { createIntentVersions } from "@core/src/features/orders/infrastructure/reader/stages/intent/versions";
import { contextMessage, readingInput } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent-test-support";
import { modelTextOf, pinnedModelTextPath } from "@core/src/features/orders/infrastructure/reader/runtime/prompt-registry";
import { instructionsFor, jsonSchemaFor, locatorText } from "@core/src/features/products/infrastructure/product-matching/product-locator";
import type { ReadingInput } from "@core/src/features/orders/domain/reader/readings";
import type { StageVersion } from "@core/src/features/orders/infrastructure/reader/runtime/stage-version";
import type { IntentReading } from "@core/src/features/orders/domain/reader/readings";

const versions = createIntentVersions(20_000);
const names = ["intent-v1", "intent-v2", "intent-v3"] as const;
const inputs: Readonly<Record<string, ReadingInput>> = {
  text: readingInput(),
  context: readingInput({ context: [contextMessage(1)] }),
};
/** The version that runs for an input, as the stage adapter picks it. */
const running = (name: string, input: ReadingInput): StageVersion<ReadingInput, IntentReading> => versions[name]!.insteadFor?.(input) ?? versions[name]!;
const answer = (over: Record<string, unknown> = {}) => ({ outcome: "no_intent", noIntentReason: "question", language: "es", requests: [], addresses: [],
  alsoForSeller: "no", complaint: "no", waitsForSeller: "no", otherLanguage: false, listChoice: null, ...over });

describe("reply facts of the intent stage", () => {
  test("without a reply context every intent version and the locator render the text of today (pinned model text)", () => {
    for (const name of names) for (const input of Object.values(inputs)) {
      const version = running(name, input);
      expect(version.version).not.toContain("reply-facts");
      const pinned = JSON.parse(readFileSync(join(import.meta.dirname, pinnedModelTextPath(version.version)), "utf8")) as object;
      expect(pinned).toMatchObject(JSON.parse(JSON.stringify(modelTextOf(version))) as object);
      expect(version.renderInput(input)).not.toContain("Numbered list");
    }
    const locator = { image: { bytes: new Uint8Array(), contentType: "image/jpeg" as const }, caption: "lo quiero", vocabulary: [], recentMessages: [] };
    expect(instructionsFor(locator)).not.toContain("paymentScreenshot");
    expect(JSON.stringify(jsonSchemaFor(locator))).not.toContain("paymentScreenshot");
    expect(locatorText(locator)).toBe("Caption: lo quiero\nTags: none.");
  });

  test("with a reply context each version keeps its order instructions and only appends the facts", () => {
    for (const name of names) for (const input of Object.values(inputs)) {
      const base = running(name, input);
      const withReply: ReadingInput = { ...input, reply: { list: null } };
      const variant = running(name, withReply);
      expect(variant.version).toBe(`${base.version}+reply-facts-v1`);
      expect(variant.instructions.startsWith(`${base.instructions}\n\n`)).toBe(true);
      expect(variant.renderInput(withReply)).toBe(base.renderInput(input));
      expect(Object.keys((variant.jsonSchema as { properties: object }).properties)).toEqual([
        ...Object.keys((base.jsonSchema as { properties: object }).properties), "alsoForSeller", "complaint", "waitsForSeller", "otherLanguage", "listChoice"]);
      const listed: ReadingInput = { ...input, reply: { list: ["Polo básico", "Gorra"] } };
      expect(variant.renderInput(listed)).toBe(`Numbered list the shop sent last:\n1. Polo básico\n2. Gorra\n${base.renderInput(input)}`);
    }
  });

  test("a pick of the list is read with the words that pick it", () => {
    const input = readingInput({ reply: { list: ["Polo", "Gorra"] } });
    const listChoice = { request: 1, position: 2, words: "el 2" };
    const parsed = running("intent-v1", input).parse(answer({ listChoice }), input);
    expect(parsed).toMatchObject({ success: true, data: { reply: { listChoice } } });
  });

  test("an unsure fact counts as yes", () => {
    const input = readingInput({ reply: { list: null } });
    const parsed = running("intent-v1", input).parse(answer({ complaint: "unsure", waitsForSeller: "yes" }), input);
    expect(parsed).toMatchObject({ success: true, data: { kind: "no_intent", reply: { facts: { alsoForSeller: false, complaint: true, waitsForSeller: true, otherLanguage: false }, listChoice: null } } });
  });

  test("an invalid block leaves the order part read and the facts unavailable", () => {
    const input = readingInput({ reply: { list: null } });
    const parsed = running("intent-v1", input).parse(answer({ complaint: "maybe" }), input);
    expect(parsed).toMatchObject({ success: true, data: { kind: "no_intent", reason: "question", reply: { facts: "unavailable", listChoice: null } } });
  });

  test("a buyer in another language keeps today's suggested questions", () => {
    const input = readingInput({ reply: { list: null } });
    const parsed = running("intent-v1", input).parse(answer({ otherLanguage: true }), input);
    expect(parsed).toMatchObject({ success: true, data: { language: "es", reply: { facts: { otherLanguage: true } } } });
  });
});
