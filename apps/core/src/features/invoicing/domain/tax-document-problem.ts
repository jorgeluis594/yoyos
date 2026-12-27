import { submissionFailureReasons, type SubmissionFailureReason, type TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";

export const taxDocumentProblemKinds = ["unconfirmed", "rejected", "checks_stopped", "send_stopped"] as const;
export type TaxDocumentProblemKind = (typeof taxDocumentProblemKinds)[number];

export const rejectedProblemReasons = ["provider_rejected", "duplicate_number", "tax_authority_rejected", "tax_authority_rejected_after_issue"] as const;
export const stoppedChecksReasons = ["tax_authority_silent", "xml_missing", "tax_authority_silent_and_xml_missing"] as const;

/** A problem of one boleta or factura that somebody has to look at. `startedAt` is null when the state does not store the moment. */
export type TaxDocumentProblem =
  | Readonly<{ kind: "unconfirmed"; reason: SubmissionFailureReason; startedAt: Date }>
  | Readonly<{ kind: "rejected"; reason: (typeof rejectedProblemReasons)[number]; startedAt: Date }>
  | Readonly<{ kind: "checks_stopped"; reason: (typeof stoppedChecksReasons)[number]; startedAt: null }>
  | Readonly<{ kind: "send_stopped"; reason: SubmissionFailureReason; startedAt: null }>;

/** What happened and why, without the moment. */
export type TaxDocumentProblemCause = CauseOf<TaxDocumentProblem>;
type CauseOf<P> = P extends TaxDocumentProblem ? Readonly<{ kind: P["kind"]; reason: P["reason"] }> : never;

const reasonsOf: Readonly<Record<TaxDocumentProblemKind, readonly string[]>> = {
  unconfirmed: submissionFailureReasons, rejected: rejectedProblemReasons, checks_stopped: stoppedChecksReasons, send_stopped: submissionFailureReasons,
};

/** A stored pair of problem and reason, or null when they do not belong together. */
export function problemCauseOf(kind: string, reason: string): TaxDocumentProblemCause | null {
  const known = taxDocumentProblemKinds.find((candidate) => candidate === kind);
  return known && reasonsOf[known].includes(reason) ? { kind: known, reason } as TaxDocumentProblemCause : null;
}

/** The problem of a stored submission, if any. Each status has at most one. */
export function problemOf(submission: TaxSubmission): TaxDocumentProblem | null {
  switch (submission.status) {
    // Without a reason the send is still running (or its verdict was not stored and the next lookup decides).
    case "unconfirmed": return submission.failureReason ? { kind: "unconfirmed", reason: submission.failureReason, startedAt: submission.unconfirmedAt } : null;
    case "rejected": {
      const reason = submission.reason === "not_registered" ? "provider_rejected"
        : submission.reason === "tax_authority_rejected" && submission.issuedAt ? "tax_authority_rejected_after_issue" : submission.reason;
      return { kind: "rejected", reason, startedAt: submission.rejectedAt };
    }
    case "issued": {
      const silent = submission.taxAuthority.kind === "pending";
      const xmlMissing = submission.xmlStoredAt === null;
      if (submission.nextCheckAt !== null || (!silent && !xmlMissing)) return null;
      return { kind: "checks_stopped", reason: silent && xmlMissing ? "tax_authority_silent_and_xml_missing" : silent ? "tax_authority_silent" : "xml_missing", startedAt: null };
    }
    case "queued": return submission.nextCheckAt === null ? { kind: "send_stopped", reason: submission.failureReason ?? "not_recorded", startedAt: null } : null;
  }
}
