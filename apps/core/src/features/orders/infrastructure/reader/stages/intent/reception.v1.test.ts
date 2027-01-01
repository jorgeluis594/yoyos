import { describe, expect, test } from "vitest";
import type { IntentReading, ReadingInput } from "@core/src/features/orders/domain/reader/readings";
import type { StageVersion } from "@core/src/features/orders/infrastructure/reader/runtime/stage-version";
import { createIntentVersions } from "@core/src/features/orders/infrastructure/reader/stages/intent/versions";
import { readingInput } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent-test-support";

const versions = createIntentVersions(20_000);
const running = (input: ReadingInput): StageVersion<ReadingInput, IntentReading> => versions["intent-v1"]!.insteadFor?.(input) ?? versions["intent-v1"]!;
const waiting: ReadingInput = { ...readingInput(), awaitsDelivery: true };
const answer = { outcome: "no_intent", noIntentReason: "question", language: "es", requests: [], addresses: [] };

describe("the reception block of the intent stage", () => {
  test("is only there when an order of the chat waits for delivery, after the version's own text", () => {
    const base = running(readingInput());
    const variant = running(waiting);

    expect(base.version).toBe("intent-v1");
    expect(variant.version).toBe("intent-v1+reception-v1");
    expect(variant.instructions.startsWith(`${base.instructions}\n\n`)).toBe(true);
    expect(variant.renderInput(waiting)).toBe(base.renderInput(waiting));
    expect((variant.jsonSchema as { required: string[] }).required).toContain("reception");
  });

  test("an invalid reception block is doubtful and keeps the order part of the reading", () => {
    const base = running(readingInput()).parse(answer, waiting);
    expect(base.success).toBe(true);

    for (const reception of ["yes", 3, null, undefined]) {
      expect(running(waiting).parse({ ...answer, reception }, waiting)).toEqual({ success: true, data: { ...(base.success ? base.data : {}), reception: "unsure" } });
    }
    expect(running(waiting).parse({ ...answer, reception: "received" }, waiting)).toMatchObject({ success: true, data: { reception: "received" } });
  });
});
