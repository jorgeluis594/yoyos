import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import type { CheckSummary } from "@core/src/features/invoicing/application/check-tax-submission";
import { decideAfterSend } from "@core/src/features/invoicing/application/send-outcome-to-handler-result";

const summary = (status: TaxSubmission["status"], kind: CheckSummary["kind"]) => ok({ submission: { status } as TaxSubmission, kind });

describe("decideAfterSend", () => {
  test("a send that certainly did not reach the provider is retryable", () => {
    expect(decideAfterSend(summary("queued", "updated"), 1, 4)).toBe("retry");
    expect(decideAfterSend(err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }), 2, 4)).toBe("retry");
  });
  test("a send that issued, was rejected or is unconfirmed completes the job", () => {
    expect(decideAfterSend(summary("issued", "resolved"), 1, 4)).toBe("done");
    expect(decideAfterSend(summary("rejected", "resolved"), 1, 4)).toBe("done");
    expect(decideAfterSend(summary("unconfirmed", "updated"), 1, 4)).toBe("done");
    expect(decideAfterSend(summary("unconfirmed", "deferred"), 1, 4)).toBe("done");
  });
  test("a row that was not queued any more or a missing submission completes the job", () => {
    expect(decideAfterSend(summary("queued", "unchanged"), 1, 4)).toBe("done");
    expect(decideAfterSend(err({ code: "SALE_DOCUMENT_NOT_FOUND", message: "none" }), 1, 4)).toBe("done");
  });
  test("the last attempt that did not reach the provider gives up instead of retrying", () => {
    expect(decideAfterSend(summary("queued", "updated"), 4, 4)).toBe("give_up");
    expect(decideAfterSend(summary("issued", "resolved"), 4, 4)).toBe("done");
  });
});
