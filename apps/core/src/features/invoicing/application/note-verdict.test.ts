import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { noteVerdict, type NoteVerdictDeps } from "@core/src/features/invoicing/application/note-verdict";

const submission = (status: TaxSubmission["status"], taxAuthority = "pending") => ({ status, taxAuthority: { kind: taxAuthority }, companyId: "company-1", saleDocumentId: "document-1", document: { orderId: "order-1" } }) as unknown as TaxSubmission;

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
    contain: (work) => work(),
    afterCommit: (observe) => { committed.push(observe); },
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    ...overrides,
  };
  return { deps, recorded, committed, published };
}

test("a notice is published only after the commit", async () => {
  const { deps, recorded, committed, published } = world();
  await noteVerdict(submission("unconfirmed"), submission("issued"), deps);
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

test("a document first found already voided is not asked to be sent", async () => {
  const { deps, recorded } = world();
  await noteVerdict(submission("unconfirmed"), submission("issued", "voided"), deps);
  expect(recorded).toEqual([]);
});

const down = err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" });
const invalid = err({ code: "INVALID_STORED_DATA" as const, message: "invalid" });
test.each<[string, TaxSubmission["status"], Partial<NoteVerdictDeps>, string]>([
  ["the setting", "rejected", { findAutomaticIssueSince: async () => invalid }, "INVALID_STORED_DATA"],
  ["the request", "issued", { findDocumentRequest: async () => down }, "PERSISTENCE_UNAVAILABLE"],
  ["the share", "issued", { findDocumentShare: async () => down }, "PERSISTENCE_UNAVAILABLE"],
  ["the insert", "issued", { recordTeamNotice: async () => down }, "PERSISTENCE_UNAVAILABLE"],
  ["a statement of the savepoint", "issued", { contain: async () => err({ code: "CONTAINED_FAILURE", errorCode: "LOCK_TIMEOUT", message: "timeout" }) }, "LOCK_TIMEOUT"],
])("a failure of %s does not fail the verdict: it is logged once and nothing is published", async (_part, status, overrides, errorCode) => {
  const errors: unknown[] = [];
  const { deps, committed } = world({ ...overrides, log: { info: () => undefined, warn: () => undefined, error: (fields: unknown) => { errors.push(fields); } } });
  await expect(noteVerdict(submission("unconfirmed"), submission(status), deps)).resolves.toBeUndefined();
  expect(errors).toEqual([{ event: "team_notice_not_recorded", companyId: "company-1", saleDocumentId: "document-1", status, errorCode }]);
  expect(committed).toEqual([]);
});

test("a repeated notice is not published again", async () => {
  const repeated = world({ recordTeamNotice: async () => ok(null) });
  await noteVerdict(submission("issued"), submission("rejected"), repeated.deps);
  expect(repeated.committed).toEqual([]);
});
