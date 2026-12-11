import { describe, expect, test, vi } from "vitest";
import type { UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import type { AssistantConnectionId, OAuthClientId } from "@core/src/features/assistants/domain/assistant-connection";
import { formatAuditPrice, type WriteAuditEntry } from "@core/src/features/assistants/domain/write-audit";
import { insertWriteAudit } from "@core/src/features/assistants/infrastructure/write-audit-repository";

const entry = (overrides: Partial<WriteAuditEntry> = {}): WriteAuditEntry => ({
  id: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0010",
  operation: "edit_product",
  connection: {
    id: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0001" as AssistantConnectionId, oauthClientId: "client-1" as OAuthClientId, agentName: null,
    returnTarget: { kind: "this_device" }, authorizedByUserId: "user-1" as UserId,
  },
  productId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0020",
  variant: null,
  changes: [{ field: "name", before: "Polo", after: "Polo básico" }],
  photoSources: [],
  at: new Date("2026-12-10T12:00:00.000Z"),
  ...overrides,
});

describe("insertWriteAudit", () => {
  test("refuses an audit entry without changes before inserting it", async () => {
    const diagnostic = vi.spyOn(log, "error").mockImplementation(() => undefined);
    try {
      await expect(insertWriteAudit(entry({ changes: [] }))).resolves.toMatchObject({ success: false, error: { code: "INVALID_AUDIT_ENTRY" } });
      expect(diagnostic).toHaveBeenCalledTimes(1);
    } finally { diagnostic.mockRestore(); }
  });

  test("refuses an entry whose operation and variant disagree", async () => {
    const diagnostic = vi.spyOn(log, "error").mockImplementation(() => undefined);
    try {
      await expect(insertWriteAudit(entry({ operation: "edit_variant", variant: null }))).resolves.toMatchObject({ success: false });
      await expect(insertWriteAudit(entry({ variant: { id: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0030", label: "Rojo", sku: null } }))).resolves.toMatchObject({ success: false });
    } finally { diagnostic.mockRestore(); }
  });
});

describe("formatAuditPrice", () => {
  test("writes the currency code and the decimal amount from integer cents", () => {
    expect(formatAuditPrice("PEN", 5990)).toBe("PEN 59.90");
    expect(formatAuditPrice("USD", 5)).toBe("USD 0.05");
    expect(formatAuditPrice("PEN", 100000)).toBe("PEN 1000.00");
  });
});
