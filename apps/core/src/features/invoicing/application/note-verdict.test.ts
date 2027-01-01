import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { noteVerdict, type NoteVerdictDeps } from "@core/src/features/invoicing/application/note-verdict";

const submission = (status: TaxSubmission["status"]) => ({ status, companyId: "company-1", saleDocumentId: "document-1", document: { orderId: "order-1" } }) as unknown as TaxSubmission;

function world(overrides: Partial<NoteVerdictDeps> = {}) {
  const recorded: string[] = [];
  const committed: (() => void)[] = [];
  const published: unknown[] = [];
  const deps: NoteVerdictDeps = {
    findAutomaticIssueSince: async () => ok(new Date()),
    findDocumentRequest: async () => ok({ id: "document-1", orderId: "order-1", state: "issued", attended: false, reason: null, firstFailedAt: null } as never),
    findDocumentShare: async () => ok({ handedOverAt: null }),
    recordTeamNotice: async (notice) => { recorded.push(notice.dedupeKey); return ok("notice-1" as never); },
    publishTeamNoticeDue: async (payload) => { published.push(payload); return ok(undefined); },
    afterCommit: (observe) => { committed.push(observe); },
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    ...overrides,
  };
  return { deps, recorded, committed, published };
}

test("a notice is published only after the commit", async () => {
  const { deps, recorded, committed, published } = world();
  expect(await noteVerdict(submission("unconfirmed"), submission("issued"), deps)).toEqual(ok(null));
  expect(recorded).toEqual(["document_to_send:document-1"]);
  expect(published).toEqual([]);
  committed.forEach((observe) => observe());
  expect(published).toEqual([{ companyId: "company-1", noticeId: "notice-1" }]);
});

test("a check that does not change the state, an order without request or another document's request tells nothing", async () => {
  for (const [before, overrides] of [
    ["issued", {}],
    ["unconfirmed", { findDocumentRequest: async () => ok(null) }],
    ["unconfirmed", { findDocumentRequest: async () => ok({ id: "other", attended: false } as never) }],
  ] as const) {
    const { deps, recorded } = world(overrides);
    await noteVerdict(submission(before), submission("issued"), deps);
    expect(recorded).toEqual([]);
  }
});

test("a failed read fails the verdict's transaction, and a repeated notice is not published again", async () => {
  const down = err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" });
  expect(await noteVerdict(submission("unconfirmed"), submission("rejected"), world({ findAutomaticIssueSince: async () => down }).deps)).toEqual(down);
  const repeated = world({ recordTeamNotice: async () => ok(null) });
  await noteVerdict(submission("issued"), submission("rejected"), repeated.deps);
  expect(repeated.committed).toEqual([]);
});
