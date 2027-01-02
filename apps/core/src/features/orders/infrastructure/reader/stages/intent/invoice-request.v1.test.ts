import { describe, expect, test } from "vitest";
import type { IntentReading, ReadingInput } from "@core/src/features/orders/domain/reader/readings";
import type { StageVersion } from "@core/src/features/orders/infrastructure/reader/runtime/stage-version";
import { createIntentVersions } from "@core/src/features/orders/infrastructure/reader/stages/intent/versions";
import { readingInput } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent-test-support";

const versions = createIntentVersions(20_000);
const running = (input: ReadingInput): StageVersion<ReadingInput, IntentReading> => versions["intent-v1"]!.insteadFor?.(input) ?? versions["intent-v1"]!;
const issuing: ReadingInput = { ...readingInput(), asksInvoice: true };
const answer = { outcome: "no_intent", noIntentReason: "question", language: "es", requests: [], addresses: [] };

describe("the invoice request block of the intent stage", () => {
  test("is only there while automatic issue is on, after the version's own text", () => {
    const base = running(readingInput());
    const variant = running(issuing);

    expect(variant.version).toBe("intent-v1+invoice-request-v1");
    expect(variant.instructions.startsWith(`${base.instructions}\n\n`)).toBe(true);
    expect(variant.renderInput(issuing)).toBe(base.renderInput(issuing));
    expect((variant.jsonSchema as { required: string[] }).required).toContain("invoiceRequested");
  });

  test("goes after the reception block, and both are read", () => {
    const both: ReadingInput = { ...issuing, awaitsDelivery: true };

    expect(running(both).version).toBe("intent-v1+reception-v1+invoice-request-v1");
    expect(running(both).parse({ ...answer, reception: "none", invoiceRequested: "yes" }, both)).toMatchObject({ success: true, data: { reception: "none", invoiceRequested: "yes" } });
  });

  test("an invalid block is doubtful and keeps the order part of the reading", () => {
    const base = running(readingInput()).parse(answer, issuing);
    expect(base.success).toBe(true);

    for (const invoiceRequested of ["maybe", 3, null, undefined]) {
      expect(running(issuing).parse({ ...answer, invoiceRequested }, issuing)).toEqual({ success: true, data: { ...(base.success ? base.data : {}), invoiceRequested: "unsure" } });
    }
    expect(running(issuing).parse({ ...answer, invoiceRequested: "no" }, issuing)).toMatchObject({ success: true, data: { invoiceRequested: "no" } });
  });
});
