import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { AssistantConnectionId } from "@core/src/features/assistants/domain/assistant-connection";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { WriteAuditEntry } from "@core/src/features/assistants/domain/write-audit";
import type { AuditableVariant } from "@core/src/features/assistants/domain/write-diff-variant";
import { auditAccessData } from "@core/src/features/assistants/application/assistant-fixtures";
import {
  editVariantByAssistant, type EditVariantDependencies, type EditVariantFailure, type EditVariantRequest, type VariantEdited, type VariantStorefront,
} from "@core/src/features/assistants/application/edit-variant-by-assistant";

const access: AssistantAccess = {
  companyId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0002" as CompanyId, userId: "u" as UserId, connectionId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0001" as AssistantConnectionId,
  ...auditAccessData, scopes: ["products:read", "products:write"], lastUsedAt: null,
};
const request: EditVariantRequest = { ref: { kind: "combination", productId: "p1", combination: "Rojo / M" }, changes: { stock: 5 } };
const variant: AuditableVariant = { id: "v1", label: "Rojo / M", sku: "BL-RM", currency: "PEN", salePriceCents: 5990, purchasePriceCents: null, stock: 2, active: true };
const product = { id: "p1", name: "Blusa lino", currency: "PEN", hidden: false, hasOptions: true, activeVariantCount: 3 };
const edited = (after: Partial<AuditableVariant> = {}, productOverrides: Partial<VariantEdited["product"]> = {}): VariantEdited =>
  ({ product: { ...product, ...productOverrides }, before: variant, after: { ...variant, ...after } });
const published: VariantStorefront = { published: true, customerLink: (id, currency) => (currency === "PEN" ? `https://tienda.test/productos/${id}` : null) };

function setup(result: Result<VariantEdited, EditVariantFailure>, overrides: Partial<EditVariantDependencies> = {}) {
  const calls = { transactions: [] as unknown[], audits: [] as WriteAuditEntry[], storefront: 0 };
  const deps: EditVariantDependencies = {
    transaction: async (_company, work, context) => { calls.transactions.push(context); return work(); },
    recordWrite: async (entry) => { calls.audits.push(entry); return ok(null); },
    editVariant: async () => result,
    readStorefront: async () => { calls.storefront += 1; return ok(published); },
    clock: () => new Date("2026-12-10T12:00:00.000Z"), newId: () => "audit-1",
    ...overrides,
  };
  return { deps, calls };
}

describe("editVariantByAssistant", () => {
  test("records the variant combination and SKU in the audit", async () => {
    const { deps, calls } = setup(ok(edited({ stock: 5 })));
    const result = await editVariantByAssistant(request, access, deps);
    expect(result).toMatchObject({ success: true, data: { changed: true, before: { stock: 2 }, after: { stock: 5 } } });
    expect(calls.audits).toEqual([{
      id: "audit-1", operation: "edit_variant", productId: "p1", variant: { id: "v1", label: "Rojo / M", sku: "BL-RM" },
      changes: [{ field: "stock", before: 2, after: 5 }], photoSources: [], at: new Date("2026-12-10T12:00:00.000Z"),
      connection: { id: access.connectionId, oauthClientId: access.oauthClientId, agentName: access.agentName, returnTarget: access.returnTarget, authorizedByUserId: access.authorizedByUserId },
    }]);
  });

  test("passes the connection and the tool to the transaction", async () => {
    const { deps, calls } = setup(ok(edited({ stock: 5 })));
    await editVariantByAssistant(request, access, deps);
    expect(calls.transactions).toEqual([{ connectionId: access.connectionId, tool: "editar_variante" }]);
  });

  test("answers no change and records no audit for a repeated stock", async () => {
    const { deps, calls } = setup(ok(edited({})));
    const result = await editVariantByAssistant(request, access, deps);
    expect(result).toMatchObject({ success: true, data: { changed: false, customerLink: null, lastActiveVariantGone: null } });
    expect(calls.audits).toEqual([]);
    expect(calls.storefront).toBe(0);
  });

  test("gives the customer link of an offered product of a published catalog", async () => {
    const { deps } = setup(ok(edited({ stock: 5 })));
    expect(await editVariantByAssistant(request, access, deps)).toMatchObject({ success: true, data: { customerLink: "https://tienda.test/productos/p1" } });
    const hidden = setup(ok(edited({ stock: 5 }, { hidden: true })));
    expect(await editVariantByAssistant(request, access, hidden.deps)).toMatchObject({ success: true, data: { customerLink: null } });
  });

  test("names Nueva venta and the catalog when the last active variant leaves a published catalog", async () => {
    const { deps } = setup(ok(edited({ active: false }, { activeVariantCount: 0 })));
    expect(await editVariantByAssistant(request, access, deps)).toMatchObject({ success: true, data: { lastActiveVariantGone: "sale_and_catalog", customerLink: null } });
  });

  test("names only Nueva venta when the product was hidden", async () => {
    const { deps } = setup(ok(edited({ active: false }, { activeVariantCount: 0, hidden: true })));
    expect(await editVariantByAssistant(request, access, deps)).toMatchObject({ success: true, data: { lastActiveVariantGone: "sale" } });
  });

  test("names only Nueva venta when the catalog is not published", async () => {
    const { deps } = setup(ok(edited({ active: false }, { activeVariantCount: 0 })), { readStorefront: async () => ok({ published: false, customerLink: () => null }) });
    expect(await editVariantByAssistant(request, access, deps)).toMatchObject({ success: true, data: { lastActiveVariantGone: "sale" } });
  });

  test("says nothing about the last variant when others stay active", async () => {
    const { deps } = setup(ok(edited({ active: false }, { activeVariantCount: 2 })));
    expect(await editVariantByAssistant(request, access, deps)).toMatchObject({ success: true, data: { lastActiveVariantGone: null } });
  });

  test.each([
    ["PRODUCT_NOT_FOUND"], ["VARIANT_NOT_FOUND"], ["VARIANT_AMBIGUOUS"], ["PRODUCT_WITHOUT_OPTIONS"], ["PERSISTENCE_UNAVAILABLE"],
  ] as const)("returns %s unchanged and records nothing", async (code) => {
    const { deps, calls } = setup(err({ code, message: code }));
    expect(await editVariantByAssistant(request, access, deps)).toEqual({ success: false, error: { code, message: code } });
    expect(calls.audits).toEqual([]);
  });

  test("returns the issues of a refused call", async () => {
    const refusal = { code: "INVALID_INPUT", message: "invalid", issues: [{ reason: "DUPLICATE_SKU", sku: "X" }] } as const;
    const { deps } = setup(err(refusal));
    expect(await editVariantByAssistant(request, access, deps)).toEqual({ success: false, error: refusal });
  });

  test("fails the write when the audit cannot be recorded", async () => {
    const failure = { code: "PERSISTENCE_UNAVAILABLE", message: "down" } as const;
    const { deps } = setup(ok(edited({ stock: 5 })), { recordWrite: async () => err(failure) });
    expect(await editVariantByAssistant(request, access, deps)).toEqual({ success: false, error: failure });
  });

  test("answers APPLIED_WITHOUT_ANSWER when the storefront cannot be read after deactivating the last variant", async () => {
    const down = setup(ok(edited({ active: false }, { activeVariantCount: 0 })), { readStorefront: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) });
    expect(await editVariantByAssistant(request, access, down.deps)).toMatchObject({ success: false, error: { code: "APPLIED_WITHOUT_ANSWER" } });
    const thrown = setup(ok(edited({ active: false }, { activeVariantCount: 0 })), { readStorefront: async () => { throw new Error("boom"); } });
    expect(await editVariantByAssistant(request, access, thrown.deps)).toMatchObject({ success: false, error: { code: "APPLIED_WITHOUT_ANSWER" } });
  });

  test("answers without a customer link when the storefront cannot be read for another change", async () => {
    const { deps } = setup(ok(edited({ stock: 5 })), { readStorefront: async () => { throw new Error("boom"); } });
    expect(await editVariantByAssistant(request, access, deps)).toMatchObject({ success: true, data: { changed: true, customerLink: null, lastActiveVariantGone: null } });
  });
});
