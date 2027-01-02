import { describe, expect, test } from "vitest";
import { allCases } from "@core/evals/cases";
import type { ConversationCase } from "@core/evals/cases/schema";
import { ConversationEventError } from "@core/evals/lib/conversation";
import type { AppliedConversation } from "@core/evals/lib/production";
import { conversationRecordsOf, readingOf } from "@core/evals/lib/run-case";
import type { MessageTrace } from "@core/src/features/orders/domain/reader/trace";

test("keeps the masked stage outputs and the decisions of a trace, and nothing when no reading ran", () => {
  const trace = {
    stages: [{ call: { stage: "intent", reading: "primary", provider: "fake", model: "m", promptVersion: "intent-v1", usage: null, costUsd: null, durationMs: 1, attempts: 1 },
      input: { refs: [], productIds: [], productNames: [], candidateIds: [] }, output: { stage: "intent", kind: "unsure", language: "es", addressSpans: [] }, errorCode: null }],
    decisions: [{ action: { kind: "add_item" }, risk: "low", agreement: "not_run", decision: "applied", signals: {} }],
  } as unknown as MessageTrace;

  expect(readingOf(trace)).toEqual({
    stages: [{ stage: "intent", reading: "primary", promptVersion: "intent-v1", errorCode: null, output: { stage: "intent", kind: "unsure", language: "es", addressSpans: [] } }],
    decisions: [{ action: "add_item", risk: "low", agreement: "not_run", decision: "applied" }],
  });
  expect(readingOf(null)).toBeNull();
});

test("a conversation whose event threw keeps the event as a failed record and the messages it never reached as failed too", () => {
  const testCase = { id: "c", pass: "conversation", kind: "pending-after-payment", tags: [], steps: [
    { event: "report_payment" }, { input: { text: "a" }, expected: { notice: null } }, { input: { text: "b" }, expected: { notice: null } },
  ] } as unknown as ConversationCase;
  const failure = new ConversationEventError({ event: "report_payment" }, 1, 0, new Error("The conversation has no order for report_payment"));

  const records = conversationRecordsOf(testCase, 2, { results: [], error: failure }, "eval");

  expect(records.map(({ caseId, step, repeat, passed, error }) => ({ caseId, step, repeat, passed, error }))).toEqual([
    { caseId: "c#event1", step: null, repeat: 2, passed: false, error: "The conversation has no order for report_payment" },
    { caseId: "c#1", step: 1, repeat: 2, passed: false, error: "The conversation has no order for report_payment" },
    { caseId: "c#2", step: 2, repeat: 2, passed: false, error: "The conversation has no order for report_payment" },
  ]);
});

const poloLine = { product: "polo-basico", variant: { Talla: "M", Color: "Negro" }, quantity: 1, unitPrice: 35, mentionedPrice: null };

/** The records of a conversation about one polo whose messages left these outcomes, with the order unchanged. */
function recordsOf(caseId: string, ...messages: readonly (readonly object[])[]) {
  const testCase = allCases.find(({ id }) => id === caseId) as ConversationCase;
  const results = messages.map((outcomes) => ({ result: {
    applied: { result: { success: true, data: { kind: "processed", outcomes } }, order: [poloLine], changedLines: [], attempts: 1, latencyMs: 1 },
    previousOrder: [poloLine], observation: { certainties: [], trace: null }, calls: [],
  } }));
  return conversationRecordsOf(testCase, 0, { results, error: null } as unknown as AppliedConversation, "eval");
}

describe("a conversation step with a list of expectations", () => {
  const doubt = (told: boolean) => ({ kind: "delivery_doubt", orderId: "o", reason: "problem", told });
  const secondStep = (...outcomes: readonly object[]) => recordsOf("conv-rec-doubt-once", [doubt(true), { kind: "no_intent" }], outcomes)[1]!;

  test.each([
    [[doubt(false), { kind: "no_intent" }]], [[doubt(false), { kind: "not_sales" }]], [[{ kind: "no_intent" }]], [[{ kind: "not_sales" }]],
  ])("passes with any of them, and the silence is no ignored request: %j", (outcomes) => {
    expect(secondStep(...outcomes)).toMatchObject({ caseId: "conv-rec-doubt-once#2", passed: true, facts: { decision: true, requested: false } });
  });

  test("fails when the order is marked as delivered, or the seller is told again", () => {
    expect(secondStep({ kind: "order_delivered", orderId: "o" }, { kind: "no_intent" }).passed).toBe(false);
    expect(secondStep(doubt(true), { kind: "no_intent" }).passed).toBe(false);
  });
});

test("a reception needs its order marked: a missed one fails, and a right one is no ignored request", () => {
  const firstStep = (...outcomes: readonly object[]) => recordsOf("conv-rec-delivered-then-thanks", outcomes)[0]!;

  expect(firstStep({ kind: "order_delivered", orderId: "o" }, { kind: "no_intent" })).toMatchObject({ passed: true, facts: { requested: false } });
  expect(firstStep({ kind: "no_intent" }).passed).toBe(false);
});
