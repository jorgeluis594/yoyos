import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { AssistantConnectionId } from "@core/src/features/assistants/domain/assistant-connection";
import type { WriteAuditEntry } from "@core/src/features/assistants/domain/write-audit";
import type { PhotoLink } from "@core/src/features/assistants/domain/photo-link";
import type { WriteIssue } from "@core/src/features/assistants/domain/write-issues";

/**
 * The ports every assistant write use case declares, once. The use cases import nothing from `features/products` or `src/shared/images`:
 * `src/composition/assistant-<tool>-capabilities.ts` binds these to the real adapters.
 */

/** Why a link was refused; the same literals as `PhotoLinkRefusal` of `src/shared/images` (this feature does not import that module). */
export type LinkRefusal = "not_https" | "not_public" | "unreachable" | "http_status" | "too_large" | "too_many_pixels" | "not_image" | "timeout";

export type WriteFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "IMAGE_STORAGE_UNAVAILABLE"; message: string }>;

/** What the log of a failed write names besides the store: the connection and the tool. */
export type WriteLogContext = Readonly<{ connectionId: AssistantConnectionId; tool: string }>;

/** The write transaction: opens it with the assistant write options, runs `work` and turns a failure that ends it into `WriteFailure`, logged with `context`. */
export type WriteTransaction = <T, E extends { code: string; message: string }>(
  companyId: CompanyId, work: () => Promise<Result<T, E>>, context: WriteLogContext,
) => Promise<Result<T, E | WriteFailure>>;

export type ImageRef = Readonly<{ imageId: string; url: string; sourceUrl: PhotoLink }>;

export type LinkImportOutcome =
  | Readonly<{ kind: "imported"; link: PhotoLink; image: ImageRef }>
  | Readonly<{ kind: "refused"; link: PhotoLink; reason: LinkRefusal }>
  | Readonly<{ kind: "failed"; link: PhotoLink; error: WriteFailure }>;   // storage or record failure

export type PhotoLinkPorts = Readonly<{
  /** Outcomes in the order of `links`; never throws. Every import ends by `deadline`. */
  importLinks: (links: readonly PhotoLink[], deadline: Date) => Promise<readonly LinkImportOutcome[]>;
}>;

/** Inserts the audit row; joins the active transaction. */
export type RecordWrite = (entry: WriteAuditEntry) => Promise<Result<null, WriteFailure>>;

/** `pg_advisory_xact_lock` on (connection, key) when a key was sent, then on (connection, name key). Joins the active transaction. */
export type LockCreate = (
  connectionId: AssistantConnectionId, request: Readonly<{ key: string | null; name: string }>,
) => Promise<Result<null, WriteFailure>>;

/** What a write use case refuses with when the input breaks product rules: every problem found, together. */
export type InvalidWriteInput = Readonly<{ code: "INVALID_INPUT"; message: string; issues: readonly WriteIssue[] }>;
