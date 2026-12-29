import type { DeletionMarker } from "@mobile/features/account-deletion/domain/deletion-marker";

/** Why core, or the phone itself, did not delete anything. */
export type RefusalReason = "offline" | "password" | "too_many" | "scope_changed" | "email_unverified" | "other";

/** What the confirmation answered. `unknown`: it may or may not have deleted. */
export type ConfirmAnswer =
  | Readonly<{ kind: "deleted" }>
  | Readonly<{ kind: "gone" }>
  | Readonly<{ kind: "refused"; reason: RefusalReason }>
  | Readonly<{ kind: "unknown" }>;

export type DeletionAttempt =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "sending" }>
  | Readonly<{ status: "refused"; reason: RefusalReason }>
  | Readonly<{ status: "in_doubt"; marker: DeletionMarker }>
  | Readonly<{ status: "deleted"; marker: DeletionMarker }>;

export function attemptAfter(answer: ConfirmAnswer, marker: DeletionMarker): DeletionAttempt {
  switch (answer.kind) {
    case "deleted": return { status: "deleted", marker: { ...marker, state: "deleted" } };
    // The account no longer exists, whatever was asked: it is confirmed as an account.
    case "gone": return { status: "deleted", marker: { ...marker, scope: "account", state: "deleted" } };
    case "refused": return { status: "refused", reason: answer.reason };
    case "unknown": return { status: "in_doubt", marker };
  }
}

/** `exists` is null when the check got no answer. */
export function attemptAfterCheck(exists: boolean | null, marker: DeletionMarker): DeletionAttempt {
  if (exists === null) return { status: "in_doubt", marker };
  return exists ? { status: "idle" } : { status: "deleted", marker: { ...marker, state: "deleted" } };
}
