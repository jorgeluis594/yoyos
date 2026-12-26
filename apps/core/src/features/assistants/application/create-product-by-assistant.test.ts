import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { sizedPhotoUrl } from "@core/src/shared/images/application/photo-address";
import type { AssistantConnectionId, OAuthClientId } from "@core/src/features/assistants/domain/assistant-connection";
import type { PhotoLink } from "@core/src/features/assistants/domain/photo-link";
import type { WriteAuditEntry } from "@core/src/features/assistants/domain/write-audit";
import type { WriteIssue } from "@core/src/features/assistants/domain/write-issues";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { ImageRef, LinkImportOutcome, WriteFailure } from "@core/src/features/assistants/application/product-write-ports";
import {
  createProductByAssistant, type CreateAnswerSource, type CreateByAssistantError, type CreateKeyRow, type CreateProductDependencies, type CreateProductInput,
} from "@core/src/features/assistants/application/create-product-by-assistant";

vi.mock("@core/src/shared/infrastructure/logger", () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const now = new Date("2026-12-10T12:00:00.000Z");
const connectionId = "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0001" as AssistantConnectionId;
const access: AssistantAccess = {
  companyId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0002" as CompanyId, userId: "user-1" as UserId, connectionId, scopes: ["products:write"], lastUsedAt: null,
  oauthClientId: "client-1" as OAuthClientId, agentName: null, returnTarget: { kind: "web", domain: "claude.ai" }, authorizedByUserId: "user-1" as UserId,
};
const source = (name = "Blusa lino"): CreateAnswerSource => ({
  storefront: { currency: "PEN", catalog: { kind: "hidden" } },
  product: { id: "p-1", name, hidden: false, description: null, categories: [], options: [], active: { kind: "none", sku: { kind: "single", sku: null } }, customerLink: null, variants: [], photos: [] },
});
const input = (overrides: Partial<CreateProductInput> = {}): CreateProductInput => ({
  key: "k-1", name: "Blusa lino", description: null, hidden: false, categoryNames: ["Blusas"], photoLinks: [],
  options: [{ name: "Talla", values: ["S", "M"] }], variants: [{ values: ["S"], price: "59.90", stock: 2 }, { values: ["M"], price: "59.90", stock: 2 }], ...overrides,
});
const imageOf = (link: string, index: number): ImageRef => ({ imageId: `00000000-0000-4000-8000-00000000000${index}`, url: `https://img.test/${index}`, sourceUrl: link as PhotoLink });
const failure: WriteFailure = { code: "IMAGE_STORAGE_UNAVAILABLE", message: "storage" };

type Harness = Readonly<{ deps: CreateProductDependencies; audits: WriteAuditEntry[]; keys: CreateKeyRow[]; created: number[]; importCalls: (readonly string[])[]; transactions: number[] }>;

function harness(overrides: Partial<CreateProductDependencies> = {}, options: { keys?: CreateKeyRow[]; outcome?: (link: PhotoLink, index: number) => LinkImportOutcome } = {}): Harness {
  const audits: WriteAuditEntry[] = [];
  const keys: CreateKeyRow[] = options.keys ?? [];
  const created: number[] = [];
  const importCalls: (readonly string[])[] = [];
  const transactions: number[] = [];
  const deps: CreateProductDependencies = {
    photos: { importLinks: async (links) => { importCalls.push(links); return links.map((link, index) => options.outcome?.(link, index) ?? { kind: "imported", link, image: imageOf(link, index) }); } },
    transaction: async (_companyId, work) => { transactions.push(1); return work(); },
    recordWrite: async (entry) => { audits.push(entry); return ok(null); },
    lockCreate: async () => ok(null),
    findCreateKey: async (_c, connection, key, since) => {
      const row = keys.find((candidate) => candidate.connectionId === connection && candidate.key === key && candidate.createdAt > since);
      return ok(row ? { fingerprint: row.fingerprint, productId: row.productId } : null);
    },
    saveCreateKey: async (row) => { keys.push(row); return ok(null); },
    deleteExpiredKeys: async () => ok(null),
    findRecentTwin: async () => ok(null),
    storeCurrency: async () => ok("PEN"),
    precheckCreate: async () => ok([]),
    createProduct: async (request, photos) => {
      created.push(1);
      return ok({ productId: "p-1", audit: { name: request.name, variantCount: request.variants.length, categories: request.categoryNames, hidden: request.hidden, photoIds: photos.map((photo) => photo.imageId) } });
    },
    readCreated: async (_access, productId) => ok(productId === "p-1" ? source() : null),
    fingerprint: (value) => JSON.stringify({ ...value, key: null }),
    clock: () => now, newId: () => "audit-1", importDeadlineMs: 19_000, ...overrides,
  };
  return { deps, audits, keys, created, importCalls, transactions };
}

const run = (h: Harness, value: CreateProductInput = input()) => createProductByAssistant(value, access, h.deps);
const failed = (result: Result<unknown, CreateByAssistantError>) => (result.success ? null : result.error);

describe("createProductByAssistant", () => {
  test("replays the create answer for the same key and inputs without writing", async () => {
    const first = harness();
    expect((await run(first)).success).toBe(true);
    expect(first.keys).toHaveLength(1);
    const second = harness({}, { keys: first.keys });
    const replayed = await run(second);
    expect(replayed).toMatchObject({ success: true, data: { replayed: true } });
    expect(second.created).toHaveLength(0);
    expect(second.audits).toHaveLength(0);
    expect(second.transactions).toHaveLength(0);
  });

  test("refuses the same key with other inputs naming the product", async () => {
    const first = harness();
    await run(first);
    const second = harness({}, { keys: first.keys });
    const error = failed(await run(second, input({ name: "Blusa lino", variants: [{ values: ["S"], price: "70", stock: 1 }, { values: ["M"], price: "70", stock: 1 }] })));
    expect(error).toMatchObject({ code: "KEY_REUSED", productId: "p-1", productName: "Blusa lino" });
    expect(second.created).toHaveLength(0);
  });

  test("ignores a key older than 24 hours", async () => {
    const old: CreateKeyRow = { connectionId, key: "k-1", fingerprint: "other", productId: "p-0", createdAt: new Date(now.getTime() - 24 * 60 * 60 * 1000 - 1) };
    const h = harness({}, { keys: [old] });
    expect((await run(h)).success).toBe(true);
    expect(h.created).toHaveLength(1);
  });

  test("never applies a key of another connection", async () => {
    const other: CreateKeyRow = { connectionId: "11111111-1111-4111-8111-111111111111" as AssistantConnectionId, key: "k-1", fingerprint: "other", productId: "p-0", createdAt: now };
    const h = harness({}, { keys: [other] });
    expect((await run(h)).success).toBe(true);
    expect(h.created).toHaveLength(1);
  });

  test("refuses a keyless twin of the last 60 seconds with its link", async () => {
    const seen: Date[] = [];
    const h = harness({ findRecentTwin: async (_c, _request, since) => { seen.push(since); return ok({ productId: "p-9", productName: "Blusa Lino" }); } });
    const error = failed(await run(h, input({ key: null, name: "blusa  LINO" })));
    expect(error).toMatchObject({ code: "TWIN_CREATED", productId: "p-9", productName: "Blusa Lino" });
    expect(now.getTime() - seen[0]!.getTime()).toBe(60_000);
    expect(h.created).toHaveLength(0);
  });

  test("locks a keyless create on its name with repeated spaces collapsed", async () => {
    const locked: string[] = [];
    const h = harness({ lockCreate: async (_connection, request) => { locked.push(request.name); return ok(null); } });
    await run(h, input({ key: null, name: "Blusa   lino" }));
    expect(locked).toEqual(["Blusa lino"]);
  });

  test("lists every failed link with its position and reason and writes nothing", async () => {
    const h = harness({}, { outcome: (link, index) => (index === 0 ? { kind: "imported", link, image: imageOf(link, 1) } : { kind: "refused", link, reason: index === 1 ? "not_image" : "too_large" }) });
    const error = failed(await run(h, input({ photoLinks: ["https://a.test/1.jpg", "https://a.test/post", "https://a.test/big.jpg"] })));
    expect(error).toMatchObject({ code: "INVALID_INPUT", photos: [{ position: 2, reason: "not_image" }, { position: 3, reason: "too_large" }] });
    expect(h.created).toHaveLength(0);
    expect(h.audits).toHaveLength(0);
    expect(h.transactions).toHaveLength(0);
  });

  test("lists input issues and failed links together", async () => {
    const issue: WriteIssue = { reason: "UNKNOWN_CATEGORY", category: "Blusas", storeCategories: ["Polos"] };
    const h = harness({ precheckCreate: async () => ok([issue]) }, { outcome: (link) => ({ kind: "refused", link, reason: "unreachable" }) });
    const error = failed(await run(h, input({ photoLinks: ["https://a.test/1.jpg"] })));
    expect(error).toMatchObject({ code: "INVALID_INPUT", issues: [issue], photos: [{ position: 1, reason: "unreachable" }] });
  });

  test("a sized address in a new product imports and records the original", async () => {
    const original = "https://img.yoyos.lat/1.jpg";
    const h = harness();
    await run(h, input({ photoLinks: [`  ${sizedPhotoUrl(original, "small")}  `] }));
    expect(h.importCalls).toEqual([[original]]);
    expect(h.audits[0]?.photoSources).toEqual([{ imageId: "00000000-0000-4000-8000-000000000000", link: original }]);
  });

  test("refuses the same link twice in one call", async () => {
    const h = harness();
    const error = failed(await run(h, input({ photoLinks: ["https://a.test/1.jpg", " https://a.test/1.jpg ", "http://a.test/2.jpg"] })));
    expect(error).toMatchObject({ code: "INVALID_INPUT", photos: [{ position: 2, reason: "repeated" }, { position: 3, reason: "not_https" }] });
    expect(h.importCalls).toEqual([["https://a.test/1.jpg"]]);
  });

  test("answers storage unavailable, writing nothing, when a link import fails in storage", async () => {
    const h = harness({}, { outcome: (link) => ({ kind: "failed", link, error: failure }) });
    expect(failed(await run(h, input({ photoLinks: ["https://a.test/1.jpg"] })))).toMatchObject({ code: "IMAGE_STORAGE_UNAVAILABLE" });
    expect(h.created).toHaveLength(0);
  });

  test("records one audit entry with the links of the new photos", async () => {
    const h = harness();
    const result = await run(h, input({ photoLinks: ["https://a.test/1.jpg", "https://a.test/2.jpg"] }));
    expect(result.success).toBe(true);
    expect(h.audits).toHaveLength(1);
    expect(h.audits[0]).toMatchObject({
      operation: "create_product", productId: "p-1", variant: null, connection: { id: connectionId, authorizedByUserId: "user-1" },
      photoSources: [{ imageId: "00000000-0000-4000-8000-000000000000", link: "https://a.test/1.jpg" }, { imageId: "00000000-0000-4000-8000-000000000001", link: "https://a.test/2.jpg" }],
    });
    expect(h.audits[0]!.changes.map((change) => change.field)).toEqual(["name", "variant_count", "categories", "hidden", "general_photos"]);
    expect(h.keys).toHaveLength(1);
  });

  test("counts the images stored by a refused create in the rejection log", async () => {
    vi.mocked(log.info).mockClear();
    const h = harness({
      createProduct: async () => err({ code: "INVALID_INPUT", message: "invalid", issues: [{ reason: "DUPLICATE_SKU", sku: "BL-1" }], photos: [] }),
    });
    const error = failed(await run(h, input({ photoLinks: ["https://a.test/1.jpg", "https://a.test/2.jpg"] })));
    expect(error).toMatchObject({ code: "INVALID_INPUT", issues: [{ reason: "DUPLICATE_SKU" }] });
    const rejected = vi.mocked(log.info).mock.calls.map(([fields]) => fields as Record<string, unknown>).find((fields) => fields.event === "assistant_product_write_rejected");
    expect(rejected).toMatchObject({ errorCode: "INVALID_INPUT", issueCount: 1, refusedLinks: 0, orphanedImages: 2, reasons: ["DUPLICATE_SKU"] });
    expect(JSON.stringify(rejected)).not.toContain("a.test");
    expect(h.keys).toHaveLength(0);
  });

  test("answers applied without answer when the product cannot be read after the commit", async () => {
    const h = harness({ readCreated: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) });
    expect(failed(await run(h))).toMatchObject({ code: "APPLIED_WITHOUT_ANSWER" });
    expect(h.created).toHaveLength(1);
    expect(h.audits).toHaveLength(1);
  });

  test("answers applied without answer when the read throws after the commit", async () => {
    const h = harness({ readCreated: async () => { throw new Error("boom"); } });
    expect(failed(await run(h))).toMatchObject({ code: "APPLIED_WITHOUT_ANSWER" });
  });

  test("rolls back and writes no key when the audit insert fails", async () => {
    const h = harness({ recordWrite: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "audit" }) });
    expect(failed(await run(h))).toMatchObject({ code: "PERSISTENCE_UNAVAILABLE" });
  });

  test("replays what a concurrent retry created while the photos were downloading", async () => {
    let calls = 0;
    const h = harness({
      findCreateKey: async () => (++calls === 1 ? ok(null) : ok({ fingerprint: JSON.stringify({ ...input(), key: null }), productId: "p-1" })),
    });
    const result = await run(h);
    expect(result).toMatchObject({ success: true, data: { replayed: true } });
    expect(h.created).toHaveLength(0);
    expect(h.audits).toHaveLength(0);
  });

  test("never logs links, keys or names", async () => {
    vi.mocked(log.info).mockClear();
    const h = harness({ findRecentTwin: async () => ok({ productId: "p-9", productName: "Blusa" }) });
    await run(h, input({ key: null, name: "Blusa secreta", photoLinks: ["https://secret.test/x?token=abc"] }));
    const logged = JSON.stringify([...vi.mocked(log.info).mock.calls, ...vi.mocked(log.error).mock.calls]);
    expect(logged).not.toMatch(/secret|token|k-1/);
  });

  describe("log events", () => {
    const events = (name: string) => vi.mocked(log.info).mock.calls.map(([fields]) => fields as Record<string, unknown>).filter((fields) => fields.event === name);

    test("logs assistant_product_written after the commit, also when the answer cannot be built", async () => {
      vi.mocked(log.info).mockClear();
      await run(harness());
      expect(events("assistant_product_written")).toEqual([expect.objectContaining({
        tool: "crear_producto", productId: "p-1", variantId: null, auditId: "audit-1", changedFields: ["name", "variant_count", "categories", "hidden", "general_photos"],
        photosAdded: 0, photosRemoved: 0, replayed: false,
      })]);
      vi.mocked(log.info).mockClear();
      await run(harness({ readCreated: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) }));
      expect(events("assistant_product_written")).toHaveLength(1);
    });

    test("logs a replay as written with replayed true and without an audit", async () => {
      const first = harness();
      await run(first);
      vi.mocked(log.info).mockClear();
      await run(harness({}, { keys: first.keys }));
      expect(events("assistant_create_key_replayed")).toHaveLength(1);
      expect(events("assistant_product_written")).toEqual([expect.objectContaining({ replayed: true, auditId: null, changedFields: [] })]);
    });

    test("logs a key conflict and a twin refusal as rejected, naming only codes", async () => {
      const first = harness();
      await run(first);
      vi.mocked(log.info).mockClear();
      await run(harness({}, { keys: first.keys }), input({ name: "Otra" }));
      await run(harness({ findRecentTwin: async () => ok({ productId: "p-9", productName: "Blusa" }) }), input({ key: null }));
      expect(events("assistant_product_write_rejected").map((fields) => fields.errorCode)).toEqual(["KEY_REUSED", "TWIN_CREATED"]);
      expect(events("assistant_create_key_conflict")).toHaveLength(1);
      expect(events("assistant_create_twin_refused")).toHaveLength(1);
      expect(events("assistant_product_written")).toHaveLength(0);
    });
  });
});
