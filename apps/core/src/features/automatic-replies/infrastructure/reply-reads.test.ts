import { describe, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { findAskedByYoyos } from "@core/src/features/automatic-replies/infrastructure/reply-reads";
import type { ChatId } from "@core/src/features/orders/domain/message-order";

const rows = vi.hoisted(() => vi.fn());
vi.mock("@core/src/shared/infrastructure/persistance", () => ({ getCompanyId: () => "00000000-0000-4000-8000-000000000001", prisma: { $queryRaw: rows } }));
vi.mock("@core/src/features/business-features/composition", () => ({ automaticRepliesFeature: {}, isFeatureOn: async () => ({ success: true, data: true }) }));

const pendingId = "00000000-0000-4000-8000-000000000009";
const content = { language: "es", changes: [], unavailable: [], stillMissing: [], complete: null,
  question: { kind: "options", pendingId, quantity: 1, product: "Polo", known: {}, options: [{ name: "Talla", values: ["S"] }] } };
const broken = "00000000-0000-4000-8000-000000000002" as ChatId;
const right = "00000000-0000-4000-8000-000000000003" as ChatId;

describe("findAskedByYoyos", () => {
  test("a stored reply with invalid content leaves out its chat, not the others", async () => {
    rows.mockResolvedValueOnce([{ chatId: broken, purpose: null, content: { language: "xx" } }, { chatId: right, purpose: null, content }]);
    expect(await findAskedByYoyos([broken, right])).toEqual(ok(new Map([[right, pendingId]])));
  });
});
