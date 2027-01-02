import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ReadingContextData } from "@core/src/features/orders/application/reader/load-reading-context";
import { hasHighRiskIntent, mentionsOf, runReading, withoutQuantity, traceStagesOf, type RunReadingDependencies } from "@core/src/features/orders/application/reader/run-reading";
import type { ReaderStages, StageCall } from "@core/src/features/orders/application/reader/stages";
import type { ExtractedRequest, IntentReading, ContextMessageRef, ProductResolution, ReaderStage, Reading, RequestIntent, RequestRef } from "@core/src/features/orders/domain/reader/readings";
import { withAbort } from "@core/src/features/orders/infrastructure/reader/runtime/reading-deadline";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";
import type { TaxonomyId } from "@core/src/features/products/domain/product-tags";
import { emptyTagVocabulary } from "@core/src/features/products/domain/product-tags";

const productId = "00000000-0000-4000-8000-000000000021" as ProductId;
import type { Reception } from "@core/src/features/orders/domain/reception";

const text = "dame la polera gris en M";
const current = (quote: string) => ({ source: "current" as const, text: quote });
const intent = (id: string, kind: RequestIntent["kind"], quote = "la polera gris"): RequestIntent => ({ id: id as RequestRef, kind, quote: current(quote) });
const context = { target: { kind: "none" }, life: { alive: [], ended: [] }, contextMessageIds: new Map(), masks: new Map(), photoOutcome: null, cut: { contextDropped: 0, itemsOmitted: 0, pendingsOmitted: 0 },
  input: { current: { messageId: "m1" as ChatMessageId, kind: "text", text }, context: [], items: [], pendings: [], photoMemory: null, photo: null } } as unknown as ReadingContextData;
const call = (stage: ReaderStage, reading: Reading): StageCall => ({ stage, reading, provider: "fake", model: "m", promptVersion: "v1", usage: null, costUsd: null, durationMs: 1, attempts: 1 });
const request = (id: string, kind: ExtractedRequest["kind"]): ExtractedRequest => ({ request: id as RequestRef, kind, target: { kind: "named", words: current("la polera gris") }, values: [], quantity: null, price: null, changeVerb: null });
const chosen = (id: string): ProductResolution => ({ request: id as RequestRef, kind: "chosen", productId, values: [] });
const product = { productId, name: "Polera gris", sellable: true, attributes: [], variants: [] } as unknown as ProductForReading;

type Log = { calls: string[]; signals: AbortSignal[]; searches: number };
function fakes(over: { intent?: IntentReading; confirms?: boolean; extraction?: ExtractedRequest[]; second?: Reception | "failure" } = {}) {
  const log: Log = { calls: [], signals: [], searches: 0 };
  const intents = over.intent ?? { kind: "requests", requests: [intent("R1", "change_quantity")], language: "es", addresses: [] };
  const stages: ReaderStages = {
    readIntent: async (_input, reading) => { log.calls.push(`intent:${reading}`); return ok({ value: intents, call: call("intent", reading) }); },
    extractRequests: async (_input, _intents, reading, signal) => { log.calls.push(`extraction:${reading}`); log.signals.push(signal); return ok({ value: over.extraction ?? [request("R1", "change_quantity")], call: call("extraction", reading) }); },
    chooseProducts: async (_mentions, _candidates, reading) => { log.calls.push(`resolution:${reading}`); return ok({ value: [chosen("R1")], call: call("resolution", reading) }); },
    readHandover: async () => { throw new Error("Unexpected handover"); },
    confirmReception: async () => {
      log.calls.push("reception:confirming");
      return over.second === "failure" ? err({ code: "AI_PROVIDER_UNAVAILABLE" as const, stage: "reception" as const, call: null, message: "down" })
        : ok({ value: over.second ?? "received", call: call("reception", "confirming") });
    },
    confirms: { intent: false, extraction: over.confirms ?? true, resolution: false, reception: false, handover: false },
  };
  const deps: RunReadingDependencies = { stages, candidatesPerMention: 5, withAbort,
    findMentionCandidates: async (mentions) => { log.searches += 1; return ok({ mentions: mentions.map(() => ({ productIds: [productId], unavailableProductIds: [], matchCount: 1, tagMatchCount: 0, reasons: [], wordsSearched: 2 })), durationMs: 5, timedOut: false }); },
    findProductsForReading: async () => ok([product]), findTagVocabulary: async () => ok(emptyTagVocabulary) };
  return { deps, log };
}
const signal = () => new AbortController().signal;
const sweaters = "2271" as TaxonomyId;
const vocabulary = { entries: [{ id: sweaters, kind: "category" as const, label: "Ropa › Suéteres", attribute: null }], timedOut: false };
const addIntent: IntentReading = { kind: "requests", requests: [intent("R1", "add")], language: "es", addresses: [] };
const tagged = (tags: readonly TaxonomyId[]): ExtractedRequest => ({ ...request("R1", "add"), tags });

describe("runReading", () => {
  const heard = (reception: Reception): IntentReading => ({ kind: "no_intent", reason: "other", language: "es", addresses: [], reception });

  test("reads a reception twice only when the first reading says the buyer has the order", async () => {
    for (const [said, second, confirmed, calls] of [
      ["received", "received", true, ["intent:primary", "reception:confirming"]],
      ["received", "unsure", false, ["intent:primary", "reception:confirming"]],
      ["received", "failure", false, ["intent:primary", "reception:confirming"]],
      ["received_with_problem", "received", null, ["intent:primary"]],
    ] as const) {
      const { deps, log } = fakes({ intent: heard(said), second });
      const run = await runReading(deps, { ...context, input: { ...context.input, awaitsDelivery: true } }, [], signal());

      expect(run.success && run.data.reception).toEqual({ said, confirmed });
      expect(log.calls).toEqual(calls);
    }
  });

  test("skips extraction and resolution when the intent is no intent", async () => {
    const { deps, log } = fakes({ intent: { kind: "no_intent", reason: "greeting", language: "es", addresses: [] } });
    const run = await runReading(deps, context, [], signal());

    expect(run.success && run.data.primary.chain).toBeNull();
    expect(log.calls).toEqual(["intent:primary"]);
  });

  test("skips the search, the extraction and the resolution when the message is not about sales", async () => {
    const { deps, log } = fakes({ intent: { kind: "not_sales", language: "es", addresses: [] } });
    const run = await runReading(deps, context, [], signal());

    expect(run.success && run.data.primary).toMatchObject({ intent: { kind: "not_sales" }, chain: null });
    expect(log).toMatchObject({ calls: ["intent:primary"], searches: 0 });
  });

  test("gives the intent what the shop sells, read once per message", async () => {
    const { deps } = fakes({ intent: addIntent, extraction: [request("R1", "add")] });
    const seen: unknown[] = [];
    let reads = 0;
    await runReading({ ...deps, findTagVocabulary: async () => { reads += 1; return ok(vocabulary); },
      stages: { ...deps.stages, readIntent: async (input, reading, stageSignal) => { seen.push(input.tagVocabulary); return deps.stages.readIntent(input, reading, stageSignal); } } }, context, [], signal());

    expect(seen).toEqual([vocabulary.entries]);
    expect(reads).toBe(1);
  });

  test("starts the confirming extraction with the primary one for a high-risk intent and returns both chains", async () => {
    const { deps, log } = fakes();
    const run = await runReading(deps, context, [], signal());

    expect(run.success).toBe(true);
    if (!run.success) return;
    expect(log.calls.slice(0, 3)).toEqual(["intent:primary", "extraction:primary", "extraction:confirming"]);
    const confirmed = await run.data.confirming!.result;
    expect(confirmed?.resolutions.map(({ request }) => request)).toEqual(["R1"]);
    expect(log.searches).toBe(1);
    expect(traceStagesOf(run.data.records).map(({ call }) => `${call.stage}:${call.reading}`)).toEqual(["intent:primary", "extraction:primary", "resolution:primary", "extraction:confirming"]);
  });

  test("reuses the primary extraction instead of calling the port when the stage has no confirming configuration", async () => {
    const { deps, log } = fakes({ confirms: false });
    const run = await runReading(deps, context, [], signal());

    if (!run.success) throw new Error("expected a reading");
    const confirmed = await run.data.confirming!.result;
    expect(log.calls.filter((entry) => entry.startsWith("extraction"))).toEqual(["extraction:primary"]);
    expect(confirmed?.requests).toEqual(run.data.primary.chain?.requests);
    expect(confirmed?.resolutions).toEqual(run.data.primary.chain?.resolutions);
    expect(log.searches).toBe(1);
  });

  test("starts no confirming chain for an add", async () => {
    const { deps } = fakes({ intent: { kind: "requests", requests: [intent("R1", "add")], language: "es", addresses: [] }, extraction: [request("R1", "add")] });
    const run = await runReading(deps, context, [], signal());

    expect(run.success && run.data.confirming).toBeNull();
  });

  test("starts the confirming chain for an add or a completion when the chat has pendings, and for neither without them", async () => {
    const pendings = [{ ref: "Q1", pendingId: "p1", productIds: [productId], known: {}, quantity: 1, doubtful: false }];
    const withPending = { ...context, input: { ...context.input, pendings } } as unknown as ReadingContextData;
    const values = [{ attributeWords: null, valueWords: current("negra") }];
    const cases = [{ kind: "complete_pending" as const, extraction: { ...request("R1", "complete_pending"), target: { kind: "pending" as const, ref: "Q1" as never, named: null }, values } },
      { kind: "add" as const, extraction: request("R1", "add") }];
    for (const { kind, extraction } of cases) {
      const intents = { kind: "requests" as const, requests: [intent("R1", kind)], language: "es" as const, addresses: [] };
      const withPendings = fakes({ intent: intents, extraction: [extraction] });
      const withRun = await runReading(withPendings.deps, withPending, [], signal());
      expect(withRun.success && withRun.data.confirming).not.toBeNull();
      expect(withPendings.log.calls).toContain("extraction:confirming");

      const without = fakes({ intent: intents, extraction: [extraction] });
      const withoutRun = await runReading(without.deps, context, [], signal());
      expect(withoutRun.success && withoutRun.data.confirming === null).toBe(true);
      expect(without.log.calls.includes("extraction:confirming")).toBe(false);
    }
  });

  test("aborts the confirming chain's signal while keeping the reading's deadline, and never the primary's", async () => {
    const { deps, log } = fakes();
    const run = await runReading(deps, context, [], signal());

    if (!run.success) throw new Error("expected a reading");
    run.data.confirming!.abort();
    const [primary, confirming] = log.signals;
    expect(confirming!.aborted).toBe(true);
    expect(primary!.aborted).toBe(false);
  });

  test("searches every mention of the message in one statement", async () => {
    const { deps, log } = fakes({ intent: { kind: "requests", requests: [intent("R1", "add"), intent("R2", "add", "la polera gris")], language: "es", addresses: [] }, extraction: [request("R1", "add"), request("R2", "add")] });
    await runReading(deps, context, [], signal());

    expect(log.searches).toBe(1);
  });

  test("keeps the refs of the dropped intents when other intents survive", async () => {
    const { deps } = fakes({ intent: { kind: "requests", requests: [intent("R1", "add"), intent("R2", "add", "una casaca roja")], language: "es", addresses: [] }, extraction: [request("R1", "add")] });
    const run = await runReading(deps, context, [], signal());

    expect(run.success && run.data.primary).toMatchObject({ droppedIntents: 1, droppedRequests: ["R2"] });
  });

  test("reads one request for an extraction repeated once, keeps the other as absorbed, and keeps both when the message says the words twice", async () => {
    const once = fakes({ intent: { kind: "requests", requests: [intent("R1", "add"), intent("R2", "add")], language: "es", addresses: [] }, extraction: [request("R1", "add"), request("R2", "add")] });
    const single = await runReading(once.deps, context, [], signal());
    expect(single.success && single.data.primary.chain?.requests.map(({ request: entry }) => entry.request)).toEqual(["R1"]);
    expect(single.success && single.data.primary.chain?.absorbed).toEqual(["R2"]);

    const twice = { ...context, input: { ...context.input, current: { ...context.input.current, text: "la polera gris y la polera gris" } } } as unknown as ReadingContextData;
    const both = fakes({ intent: { kind: "requests", requests: [intent("R1", "add"), intent("R2", "add")], language: "es", addresses: [] }, extraction: [request("R1", "add"), request("R2", "add")] });
    const double = await runReading(both.deps, twice, [], signal());
    expect(double.success && double.data.primary.chain?.requests.map(({ request: entry }) => entry.request)).toEqual(["R1", "R2"]);
  });

  test("starts the confirming extraction for an add only when the order has lines", async () => {
    const add = { kind: "requests", requests: [intent("R1", "add")], language: "es", addresses: [] } as const;
    const empty = fakes({ intent: add, extraction: [request("R1", "add")] });
    const none = await runReading(empty.deps, context, [], signal());
    expect(none.success && none.data.confirming).toBeNull();

    const withLines = { ...context, input: { ...context.input, items: [{ ref: "I1", itemId: "i1", productId, variantId: "v1", productName: "Polera gris", variantAttributes: {}, quantity: 1 }] } } as unknown as ReadingContextData;
    const lines = fakes({ intent: add, extraction: [request("R1", "add")] });
    const run = await runReading(lines.deps, withLines, [], signal());
    expect(run.success && run.data.confirming).not.toBeNull();
  });

  test("drops an intent whose quote is not in the message and reads nothing more when none is left", async () => {
    const { deps, log } = fakes({ intent: { kind: "requests", requests: [intent("R1", "add", "una casaca roja")], language: "es", addresses: [] } });
    const run = await runReading(deps, context, [], signal());

    expect(run.success && run.data.primary).toMatchObject({ droppedIntents: 1, chain: null, quoteDrops: [{ requestKind: "add", field: "intent" }] });
    expect(log.calls).toEqual(["intent:primary"]);
  });

  test("fails with the stage error when the intent stage fails", async () => {
    const { deps } = fakes();
    const failing: ReaderStages = { ...deps.stages, readIntent: async () => err({ code: "AI_PROVIDER_UNAVAILABLE", stage: "intent", call: null, message: "down" }) };
    const run = await runReading({ ...deps, stages: failing }, context, [], signal());

    expect(run).toEqual({ success: false, error: expect.objectContaining({ code: "AI_PROVIDER_UNAVAILABLE", stage: "intent" }) });
  });
});

describe("helpers", () => {
  test("only a removal, a quantity change or a variant change is a high-risk intent", () => {
    expect(hasHighRiskIntent([intent("R1", "add"), intent("R2", "remove")])).toBe(true);
    expect(hasHighRiskIntent([intent("R1", "add"), intent("R2", "payment_request")])).toBe(false);
  });

  test("a mention carries the price the request states in the order's currency, with its units, and none in another currency", () => {
    const priced = (currency: "order" | "other") => ({ request: { ...request("R1", "add"), price: { amount: 45, currency, basis: "not_explicit" as const, quote: { source: "current" as const, text: "45" } },
      quantity: { value: 2, mode: "add" as const, quote: { source: "current" as const, text: "2" } } }, complete: true });
    expect(mentionsOf([priced("order")], context.input, [])[0]!.price).toEqual({ amount: 45, units: 2, basis: "not_explicit" });
    expect(mentionsOf([priced("other")], context.input, [])[0]!.price).toBeUndefined();
  });

  test("a mention is a request that names its product", () => {
    const named = { request: request("R1", "add"), complete: true };
    const unnamed = { request: { ...request("R2", "add"), target: { kind: "none" } as const }, complete: true };
    expect(mentionsOf([named, unnamed], context.input, []).map(({ request: id }) => id)).toEqual(["R1"]);
  });

  test("keeps the name when the quantity quote comes from another message", () => {
    const fromContext = { source: "context" as const, ref: "M1" as ContextMessageRef, text: "2" };
    expect(withoutQuantity(current("las 2 poleras"), fromContext)).toEqual(current("las 2 poleras"));
  });

  test("a fixed mention renders the name without the request's own quantity words", () => {
    const input = { ...context.input, items: [{ ref: "I1", itemId: "i1", productId, variantId: "v1", productName: "Polera", variantAttributes: {}, quantity: 3 }] } as unknown as typeof context.input;
    const target = { kind: "item", ref: "I1" as never, named: current("las 2 poleras") } as const;
    const extracted = { ...request("R1", "change_quantity"), target, quantity: { value: 2, mode: "decrease", quote: current("2") } } as ExtractedRequest;

    expect(mentionsOf([{ request: extracted, complete: true }], input, [])).toEqual([expect.objectContaining({ fixed: true, words: current("las poleras") })]);
    expect(withoutQuantity(current("las poleras"), current("2"))).toEqual(current("las poleras"));
    expect(withoutQuantity(current("2"), current("2"))).toEqual(current("2"));
  });

  test("a request with values for a product its target fixes is a values-only mention of that product", () => {
    const withValues = (target: ExtractedRequest["target"]) => ({ request: { ...request("R1", "complete_pending"), target, values: [{ attributeWords: null, valueWords: current("negra") }] }, complete: true });
    const input = { ...context.input, pendings: [{ ref: "Q1", pendingId: "p1", productIds: [productId], known: {}, quantity: 1, doubtful: false }],
      items: [{ ref: "I1", itemId: "i1", productId, variantId: "v1", productName: "Polera", variantAttributes: {}, quantity: 1 }] } as unknown as typeof context.input;

    expect(mentionsOf([withValues({ kind: "pending", ref: "Q1" as never, named: null })], input, [])).toEqual([expect.objectContaining({ valuesOnly: true, candidateIds: [productId] })]);
    expect(mentionsOf([withValues({ kind: "item", ref: "I1" as never, named: null })], input, [])).toEqual([expect.objectContaining({ valuesOnly: true, candidateIds: [productId] })]);
    expect(mentionsOf([withValues({ kind: "photo_same_message" })], input, [productId])).toEqual([expect.objectContaining({ valuesOnly: true, candidateIds: [productId] })]);
    expect(mentionsOf([withValues({ kind: "photo_same_message" })], input, [])).toEqual([]);
    expect(mentionsOf([withValues({ kind: "none" })], input, [productId])).toEqual([]);
  });
});

describe("values-only resolution", () => {
  test("resolves the values of a completion without searching the catalog", async () => {
    const values = [{ attributeWords: null, valueWords: current("negra") }];
    const { deps, log } = fakes({ intent: { kind: "requests", requests: [intent("R1", "complete_pending", "negra")], language: "es", addresses: [] },
      extraction: [{ ...request("R1", "complete_pending"), target: { kind: "pending", ref: "Q1" as never, named: null }, values }] });
    const withPending = { ...context, input: { ...context.input, text: "negra", current: { ...context.input.current, text: "negra" },
      pendings: [{ ref: "Q1", pendingId: "p1", productIds: [productId], known: {}, quantity: 1, doubtful: false }] } } as unknown as ReadingContextData;
    const run = await runReading(deps, withPending, [], signal());

    expect(run.success).toBe(true);
    expect(log.calls).toContain("resolution:primary");
    expect(log.searches).toBe(0);
  });
});

describe("runReading with the store's tags", () => {
  test("reads the vocabulary once for the extraction, searches a mention with its tags and records why each candidate came", async () => {
    const { deps, log } = fakes({ intent: addIntent, extraction: [tagged([sweaters])], confirms: false });
    const searched: unknown[] = [];
    let extractionInput: unknown = null;
    let reads = 0;
    const stages: ReaderStages = { ...deps.stages, extractRequests: async (input, ...rest) => { extractionInput = input.tagVocabulary; return deps.stages.extractRequests(input, ...rest); } };
    const run = await runReading({ ...deps, stages, findTagVocabulary: async () => { reads += 1; return ok(vocabulary); },
      findMentionCandidates: async (mentions) => { searched.push(...mentions); return ok({ mentions: [{ productIds: [productId], unavailableProductIds: [], matchCount: 1, tagMatchCount: 1, wordsSearched: 2,
        reasons: [{ productId, nameScore: null, tagIds: [sweaters] }] }], durationMs: 3, timedOut: false }); } }, context, [], signal());

    if (!run.success) throw new Error("expected a reading");
    expect(reads).toBe(1);
    expect(extractionInput).toEqual(vocabulary.entries);
    expect(searched).toEqual([{ words: "la polera gris", tagIds: [sweaters] }]);
    const resolution = run.data.records.find(({ stage }) => stage === "resolution");
    expect(resolution?.input.candidateReasons).toEqual([{ productId, nameScore: null, tagIds: [sweaters] }]);
    expect(log.calls).toContain("resolution:primary");
  });

  test("gives the resolution the candidates whose name matched, not the ones that came only by tags", async () => {
    const { deps } = fakes({ intent: addIntent, extraction: [tagged([sweaters])], confirms: false });
    const other = "other" as ProductId;
    let seen: unknown = null;
    const stages: ReaderStages = { ...deps.stages, chooseProducts: async (mentions, ...rest) => { seen = mentions.map(({ candidateIds, nameMatchedIds }) => ({ candidateIds, nameMatchedIds })); return deps.stages.chooseProducts(mentions, ...rest); } };
    const run = await runReading({ ...deps, stages, findTagVocabulary: async () => ok(vocabulary),
      findMentionCandidates: async () => ok({ mentions: [{ productIds: [productId, other], unavailableProductIds: [], matchCount: 1, tagMatchCount: 1, wordsSearched: 2,
        reasons: [{ productId, nameScore: 0.8, tagIds: [sweaters] }, { productId: other, nameScore: null, tagIds: [sweaters] }] }], durationMs: 3, timedOut: false }) }, context, [], signal());

    expect(run.success).toBe(true);
    expect(seen).toEqual([{ candidateIds: [productId, other], nameMatchedIds: [productId] }]);
  });

  test("stores the name score and matched tags of each text candidate on the resolution stage record of the trace", async () => {
    const { deps } = fakes({ intent: addIntent, extraction: [tagged([sweaters])], confirms: false });
    const run = await runReading({ ...deps, findTagVocabulary: async () => ok(vocabulary),
      findMentionCandidates: async () => ok({ mentions: [{ productIds: [productId], unavailableProductIds: [], matchCount: 1, tagMatchCount: 0, wordsSearched: 2,
        reasons: [{ productId, nameScore: 0.8, tagIds: [] }, { productId: "other" as ProductId, nameScore: 0.4, tagIds: [] }] }], durationMs: 3, timedOut: false }) }, context, [], signal());

    if (!run.success) throw new Error("expected a reading");
    const stages = traceStagesOf(run.data.records);
    expect(stages.find(({ call }) => call.stage === "resolution")?.input.candidateReasons).toEqual([{ productId, nameScore: 0.8, tagIds: [] }]);
    expect(stages.find(({ call }) => call.stage === "intent")?.input.candidateReasons).toEqual([]);
  });

  test("keeps the extraction tag ids of each request in the stored stage output", async () => {
    const { deps } = fakes({ intent: addIntent, extraction: [tagged([sweaters])], confirms: false });
    const run = await runReading({ ...deps, findTagVocabulary: async () => ok(vocabulary) }, context, [], signal());

    if (!run.success) throw new Error("expected a reading");
    expect(run.data.records.find(({ stage }) => stage === "extraction")?.output).toMatchObject({ stage: "extraction", requests: [{ tags: [sweaters] }] });
  });

  test("a store with no tagged product renders no vocabulary and searches by name alone", async () => {
    const { deps } = fakes({ intent: addIntent, extraction: [request("R1", "add")], confirms: false });
    const searched: unknown[] = [];
    let seen: unknown = "unset";
    const stages: ReaderStages = { ...deps.stages, extractRequests: async (input, ...rest) => { seen = input.tagVocabulary; return deps.stages.extractRequests(input, ...rest); } };
    await runReading({ ...deps, stages, findMentionCandidates: async (mentions) => { searched.push(...mentions); return deps.findMentionCandidates(mentions); } }, context, [], signal());

    expect(seen).toBeUndefined();
    expect(searched).toEqual([{ words: "la polera gris", tagIds: [] }]);
  });

  test("searches by name when the vocabulary cannot be read", async () => {
    const { deps } = fakes({ intent: addIntent, extraction: [request("R1", "add")], confirms: false });
    const run = await runReading({ ...deps, findTagVocabulary: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) }, context, [], signal());

    expect(run.success).toBe(true);
  });

  test("searches by name when the vocabulary read throws, even while the intent is still being read", async () => {
    const { deps } = fakes({ intent: addIntent, extraction: [request("R1", "add")], confirms: false });
    const run = await runReading({ ...deps, findTagVocabulary: async () => { throw new Error("unexpected"); } }, context, [], signal());

    expect(run.success).toBe(true);
  });

  test("reads the store vocabulary once for a captioned photo and shares it with the staged reading", async () => {
    const { deps } = fakes({ intent: addIntent, extraction: [tagged([sweaters])], confirms: false });
    let reads = 0;
    let seen: unknown = null;
    const stages: ReaderStages = { ...deps.stages, extractRequests: async (input, ...rest) => { seen = input.tagVocabulary; return deps.stages.extractRequests(input, ...rest); } };
    await runReading({ ...deps, stages, findTagVocabulary: async () => { reads += 1; return ok(vocabulary); } }, context, [], signal(), { vocabulary });

    expect(reads).toBe(0);
    expect(seen).toEqual(vocabulary.entries);
  });
});

describe("an unread photo caption that asks a question", () => {
  test("keeps what the intent said, with its reply facts", async () => {
    const said: IntentReading = { kind: "no_intent", reason: "question", language: "es", addresses: [],
      reply: { facts: { otherLanguage: false, alsoForSeller: true, complaint: false, waitsForSeller: false }, listChoice: null } };
    const { deps } = fakes({ intent: said });
    const stages: ReaderStages = { ...deps.stages, extractRequests: async (_input, _intents, reading) =>
      err({ code: "INVALID_AI_RESPONSE" as const, stage: "extraction" as const, message: "unusable", call: call("extraction", reading) }) };
    const read = await runReading({ ...deps, stages }, context, [productId], signal());
    expect(read.success && read.data.primary.said).toEqual(said);
  });
});
