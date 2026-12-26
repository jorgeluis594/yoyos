import type { Role } from "@core/src/features/users/domain/role-permissions";

/** A person of a company who can be named as seller. */
export type ActivePerson = Readonly<{ id: string; name: string; role: Role | null }>;
