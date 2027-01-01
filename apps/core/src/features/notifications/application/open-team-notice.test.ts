import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import { openTeamNotice } from "@core/src/features/notifications/application/open-team-notice";

const open = (notice: Readonly<{ kind: string; orderId: string | null }> | null) =>
  openTeamNotice("notice", { findNotice: async () => ok(notice && { content: { kind: notice.kind }, orderId: notice.orderId }) });

test.each(["document_not_issued", "document_rejected", "document_to_send"])("a %s notice opens its order", async (kind) => {
  expect(await open({ kind, orderId: "order" })).toEqual(ok({ kind: "order", orderId: "order" }));
});

test("a notice that does not exist is not found, and a kind without target is not supported", async () => {
  expect(await open(null)).toMatchObject({ success: false, error: { code: "NOTICE_NOT_FOUND" } });
  expect(await open({ kind: "total_changed", orderId: "order" })).toMatchObject({ success: false, error: { code: "NOTICE_NOT_SUPPORTED" } });
});
