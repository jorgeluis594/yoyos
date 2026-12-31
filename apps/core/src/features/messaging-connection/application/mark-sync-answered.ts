import type { Result } from "@shared/result";
import type { PersistenceError } from "@core/src/features/messaging-connection/application/errors";
import type { MessagingConnectionId } from "@core/src/features/messaging-connection/domain/messaging-connection";

/** Records that the contacts or the history of a connection were asked for, or answered. true when this call set the date. */
export type MarkSyncAnswered = (connectionId: MessagingConnectionId, kind: "contacts" | "history") => Promise<Result<boolean, PersistenceError>>;
