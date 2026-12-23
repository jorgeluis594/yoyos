import type { CompanyDto, CurrentAccessDto } from "@shared/contracts/registration";

export type AccessUser = Readonly<{ id: string; name: string; companyId: string | null }>;
export type Company = CompanyDto;
export type UserAccess =
  | Readonly<{ status: "verification_required"; user: AccessUser & Readonly<{ companyId: null }>; company: null }>
  | Readonly<{ status: "company_required"; user: AccessUser & Readonly<{ companyId: null }>; company: null }>
  /** The person's access to the business is off: only the business, to name it. */
  | Readonly<{ status: "deactivated"; user: AccessUser & Readonly<{ companyId: string }>; company: Company }>
  | Readonly<{ status: "ready"; user: AccessUser & Readonly<{ companyId: string }>; company: Company; permissions: readonly string[]; features: readonly string[] }>;
export type ReadyAccess = Extract<UserAccess, { status: "ready" }>;

/** Screens ask for a permission, never for a role. A value this version does not know is ignored. */
export const can = (access: ReadyAccess, permission: string): boolean => access.permissions.includes(permission);

export function toUserAccess(dto: CurrentAccessDto): UserAccess {
  switch (dto.status) {
    case "ready": return { status: "ready", user: dto.user, company: dto.company, permissions: dto.permissions, features: dto.features };
    case "deactivated": return { status: "deactivated", user: dto.user, company: dto.company };
    case "verification_required": return { status: "verification_required", user: dto.user, company: null };
    case "company_required": return { status: "company_required", user: dto.user, company: null };
  }
}
