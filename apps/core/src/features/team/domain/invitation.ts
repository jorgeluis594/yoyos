import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { Role } from "@core/src/features/users";
import type { MemberPlaces } from "@core/src/features/team/domain/member-places";

export type InvitationId = string & { readonly __brand: "InvitationId" };
/** Trimmed and lowercased: every comparison of addresses depends on it. */
export type InvitationEmail = string & { readonly __brand: "InvitationEmail" };
export type InvalidEmailError = Readonly<{ code: "INVALID_EMAIL"; message: string }>;

export type Invitation = Readonly<{ id: InvitationId; email: InvitationEmail; role: Role; expiresAt: Date; sentAt: Date }> & MemberPlaces;
/** A valid invitation of the signed-in account's own address. */
export type ReceivedInvitation = Readonly<{ companyId: CompanyId; companyName: string; role: Role; sentAt: Date }>;

const emailSchema = z.email();

export function parseInvitationEmail(value: string): Result<InvitationEmail, InvalidEmailError> {
  const normalized = value.trim().toLowerCase();
  return emailSchema.safeParse(normalized).success ? ok(normalized as InvitationEmail) : err({ code: "INVALID_EMAIL", message: "Invalid email" });
}

export const invitationExpiry = (now: Date, days: number) => new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
export const isExpired = (invitation: Pick<Invitation, "expiresAt">, now: Date) => invitation.expiresAt.getTime() <= now.getTime();
