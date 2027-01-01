import { err, ok } from "@shared/functional";
import { beforeEach, expect, test, vi } from "vitest";
import { findDocumentNumber } from "@core/src/features/invoicing/document-number-composition";
import { claimTeamNotice, releaseTeamNotice } from "@core/src/features/automatic-replies/team-notice-composition";
import { createSendTeamNoticeHandler } from "@core/src/features/notifications/composition";
import type { OrderId } from "@core/src/features/orders/domain/order";

vi.mock("@core/src/features/invoicing/document-number-composition", () => ({ findDocumentNumber: vi.fn() }));
vi.mock("@core/src/features/automatic-replies/team-notice-composition", () => ({ claimTeamNotice: vi.fn(), findTeamNotice: vi.fn(), releaseTeamNotice: vi.fn() }));

beforeEach(() => { vi.resetAllMocks(); });

test("a notice about an unreadable stored document keeps its claim and is not retried", async () => {
  const orderId = "order" as OrderId;
  vi.mocked(claimTeamNotice).mockResolvedValue(ok({ id: "notice", orderId, content: { kind: "document_rejected", data: { saleDocumentId: "document" } } }) as never);
  vi.mocked(findDocumentNumber).mockResolvedValue(err({ code: "INVALID_STORED_DATA", message: "Invalid stored tax submission" }));
  const handle = createSendTeamNoticeHandler(
    { findDevices: async () => ok([{ id: "device", locale: "es" }] as never), sendPush: vi.fn(), removeDevice: vi.fn() },
    { findOrderNumbers: async () => ok(new Map([[orderId, 1042]])), findProductNames: async () => ok(new Map()), teamNoticeText: vi.fn() },
  );

  const result = await handle({ companyId: "company", noticeId: "notice" } as never, {} as never, { attempt: 1 } as never);

  expect(result).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA", retryable: false } });
  expect(releaseTeamNotice).not.toHaveBeenCalled();
});
