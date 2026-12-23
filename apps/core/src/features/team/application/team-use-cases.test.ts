import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import type { Member } from "@core/src/features/team/domain/team-change";
import { parseInvitationEmail, type Invitation, type InvitationEmail, type InvitationId } from "@core/src/features/team/domain/invitation";
import { invitePerson, type InvitePersonDependencies } from "@core/src/features/team/application/invite-person";
import type { TeamAccess } from "@core/src/features/team/application/team-ports";

const access: TeamAccess = { companyId: "kira" as CompanyId, userId: "rosa" as UserId };
const rosa: Member = { id: "rosa" as UserId, name: "Rosa", email: "rosa@example.test", role: "admin", active: true };
const now = new Date("2026-12-22T15:00:00Z");

function dependencies(overrides: Partial<InvitePersonDependencies> = {}) {
  const invitation: Invitation = { id: "i1" as InvitationId, email: "ana@gmail.com" as InvitationEmail, role: "seller", expiresAt: new Date("2026-12-29T15:00:00Z"), sentAt: now };
  return {
    transaction: (_companyId, work) => work(),
    lockCompany: vi.fn(async () => ok({ name: "Kira Store" })),
    findMembers: vi.fn(async () => ok([rosa] as readonly Member[])),
    saveInvitation: vi.fn(async () => ok(invitation)),
    takeEmailSlot: vi.fn(() => true),
    sendInvitation: vi.fn(async () => ok(undefined)),
    clock: () => now,
    invitationDays: 7,
    ...overrides,
  } satisfies InvitePersonDependencies;
}
const invite = (deps: InvitePersonDependencies, email = "ana@gmail.com") => invitePerson({ email, role: "seller", language: "es" }, access, deps);

describe("invitePerson", () => {
  test("an email is compared without case or spaces", async () => {
    expect(parseInvitationEmail("  Ana@Gmail.com ")).toEqual(ok("ana@gmail.com"));
    const deps = dependencies();
    await invite(deps, " Ana@Gmail.com ");
    expect(deps.saveInvitation).toHaveBeenCalledWith(access.companyId, { email: "ana@gmail.com", role: "seller", invitedByUserId: "rosa", sentAt: now, expiresAt: new Date("2026-12-29T15:00:00Z") });
    const own = dependencies();
    expect(await invite(own, " ROSA@Example.test")).toEqual(ok({ status: "already_in_team", member: rosa }));
    expect(own.saveInvitation).not.toHaveBeenCalled();
    expect(await invite(dependencies(), "ana@")).toMatchObject({ success: false, error: { code: "INVALID_EMAIL" } });
  });

  test("a failed email leaves the invitation pending", async () => {
    const deps = dependencies({ sendInvitation: vi.fn(async () => err({ code: "EMAIL_SEND_FAILED", message: "down" })) });
    expect(await invite(deps)).toMatchObject({ success: true, data: { status: "invited", emailSent: false, invitation: { email: "ana@gmail.com" } } });
    expect(deps.saveInvitation).toHaveBeenCalledOnce();
  });

  test("the daily limit writes no invitation", async () => {
    const deps = dependencies({ takeEmailSlot: vi.fn(() => false) });
    expect(await invite(deps)).toMatchObject({ success: false, error: { code: "INVITATION_LIMIT_REACHED" } });
    expect(deps.saveInvitation).not.toHaveBeenCalled();
    expect(deps.sendInvitation).not.toHaveBeenCalled();
  });

  test("an email with another company gives the same answer as any", async () => {
    // Nothing looks the address up outside the team, so one that belongs elsewhere cannot be told apart.
    const answer = await invite(dependencies(), "luis@otra-tienda.test");
    expect(answer).toMatchObject({ success: true, data: { status: "invited", emailSent: true } });
  });

  test("a person who is no longer administrator invites nobody", async () => {
    const deps = dependencies({ findMembers: vi.fn(async () => ok([{ ...rosa, role: "seller" as const }])) });
    expect(await invite(deps)).toMatchObject({ success: false, error: { code: "PERMISSION_DENIED" } });
    expect(deps.saveInvitation).not.toHaveBeenCalled();
  });
});
