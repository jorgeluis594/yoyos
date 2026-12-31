import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { PersistenceError } from "@core/src/features/messaging-connection/application/errors";

/** Who is acting on a business's connection: the signed-in account and its company. */
export type ConnectionAccess = Readonly<{ companyId: CompanyId; userId: string }>;

export type ConnectionLog = (level: "info" | "warn" | "error", event: string, fields: Readonly<Record<string, unknown>>) => void;

export type CompanyTransaction = <T, E extends { code?: string; message: string }>(companyId: CompanyId, work: () => Promise<Result<T, E>>) => Promise<Result<T, E | PersistenceError>>;
