import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { PersistenceError } from "@core/src/features/social-publications/application/errors";
import type { SocialAccountImportRequested } from "@core/src/features/social-publications/application/events";
import type { SocialAccountConnectionId } from "@core/src/features/social-publications/domain/social-account-connection";

export type RecordImportFailureDependencies = Readonly<{
  clock: () => Date;
  /** `UPDATE … SET lastImportFailedAt WHERE id`; no row (disconnected meanwhile) is success. */
  markImportFailed: (connectionId: SocialAccountConnectionId, at: Date) => Promise<Result<null, PersistenceError>>;
  log: (event: string, fields: Readonly<Record<string, unknown>>) => void;
}>;

/** The dead letter of the import: its success makes the provider delete the failed job and release the company's ordering key. */
export async function recordSocialAccountImportFailure(
  payload: SocialAccountImportRequested,
  deps: RecordImportFailureDependencies,
): Promise<Result<null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string; retryable: true }>>> {
  const marked = await deps.markImportFailed(payload.connectionId, deps.clock());
  if (!marked.success) return err({ code: "PERSISTENCE_UNAVAILABLE", message: marked.error.message, retryable: true });
  deps.log("social_account_import_failed", { companyId: payload.companyId, connectionId: payload.connectionId, channel: "tiktok" });
  return ok(null);
}
