import type { CompanyId } from "@shared/identity";

/** Who is acting on a store's connection: the signed-in account and its company. */
export type ConnectionAccess = Readonly<{ companyId: CompanyId; userId: string }>;
