import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import type { Member } from "@core/src/features/team/domain/team-change";
import { parseInvitationEmail, type Invitation, type InvitationEmail, type InvitationId } from "@core/src/features/team/domain/invitation";
import { invitePerson, type InvitePersonDependencies } from "@core/src/features/team/application/invite-person";
import { changeMemberAccess, type ChangeMemberAccessDependencies } from "@core/src/features/team/application/change-member";
import type { TeamAccess } from "@core/src/features/team/application/team-ports";

const access: TeamAccess = { companyId: "kira" as CompanyId, userId: "rosa" as UserId };
const catalog = { branches: [{ id: "main", name: "Principal", isMain: true }, { id: "surco", name: "Surco", isMain: false }], warehouses: [{ id: "stock", name: "Principal" }] };
const rosa: Member = { id: "rosa" as UserId, name: "Rosa", email: "rosa@example.test", role: "admin", active: true };
const now = new Date("2026-12-22T15:00:00Z");

function dependencies(overrides: Partial<InvitePersonDependencies> = {}) {
  const invitation: Invitation = { id: "i1" as InvitationId, email: "ana@gmail.com" as InvitationEmail, role: "seller", branchIds: ["main"], warehouseIds: [], expiresAt: new Date("2026-12-29T15:00:00Z"), sentAt: now };
  return {
    transaction: (_companyId, work) => work(),
    lockCompany: vi.fn(async () => ok({ name: "Kira Store", closing: false })),
    findMembers: vi.fn(async () => ok([rosa] as readonly Member[])),
    saveInvitation: vi.fn(async () => ok(invitation)),
    readPlaces: vi.fn(async () => ok({ catalog, assignments: new Map() })),
    takeEmailSlot: vi.fn(() => true),
    sendInvitation: vi.fn(async () => ok(undefined)),
    clock: () => now,
    invitationDays: 7,
    ...overrides,
  } satisfies InvitePersonDependencies;
}
const invite = (deps: InvitePersonDependencies, email = "ana@gmail.com") => invitePerson({ email, role: "seller", language: "es", enabled: false, branchIds: [], warehouseIds: [] }, access, deps);

describe("invitePerson", () => {
  test("an email is compared without case or spaces", async () => {
    expect(parseInvitationEmail("  Ana@Gmail.com ")).toEqual(ok("ana@gmail.com"));
    const deps = dependencies();
    await invite(deps, " Ana@Gmail.com ");
    expect(deps.saveInvitation).toHaveBeenCalledWith(access.companyId, { email: "ana@gmail.com", role: "seller", invitedByUserId: "rosa", sentAt: now, expiresAt: new Date("2026-12-29T15:00:00Z"), branchIds: ["main"], warehouseIds: [] });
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

const eva: Member = { id: "eva" as UserId, name: "Eva", email: "eva@example.test", role: "seller", active: true };

function accessDependencies(stored = { branchIds: ["main"], warehouseIds: [] as string[] }) {
  return {
    transaction: (_companyId, work) => work(),
    lockCompany: vi.fn(async () => ok({ name: "Kira Store", closing: false })),
    findMembers: vi.fn(async () => ok([rosa, eva] as readonly Member[])),
    saveMember: vi.fn(async () => ok(null)),
    endAccountConnections: vi.fn(async () => ok([])),
    revokeClientGrant: vi.fn(async () => ok(undefined)),
    readPlaces: vi.fn(async () => ok({ catalog, assignments: new Map([[eva.id, stored]]) })),
    replaceAssignments: vi.fn(async () => ok(null)),
  } satisfies ChangeMemberAccessDependencies;
}
const change = (deps: ChangeMemberAccessDependencies, role: Member["role"], places: { branchIds?: string[]; warehouseIds?: string[] }, enabled = true) =>
  changeMemberAccess({ memberId: eva.id, role, enabled, branchIds: [], warehouseIds: [], ...places }, access, deps);

describe("changeMemberAccess", () => {
  test("saving a seller without branches or an almacenero without warehouses is refused", async () => {
    const deps = accessDependencies();
    expect(await change(deps, "seller", {})).toMatchObject({ success: false, error: { code: "PLACES_REQUIRED" } });
    expect(await change(deps, "warehouse_keeper", { branchIds: ["main"] })).toMatchObject({ success: false, error: { code: "PLACES_REQUIRED" } });
    expect(await change(deps, "seller", { branchIds: ["of-another-company"] })).toMatchObject({ success: false, error: { code: "PLACE_NOT_FOUND" } });
    expect(deps.saveMember).not.toHaveBeenCalled();
    expect(deps.replaceAssignments).not.toHaveBeenCalled();
  });

  test("saving a member's places without changing the role keeps the assistant connections", async () => {
    const deps = accessDependencies();
    expect(await change(deps, "seller", { branchIds: ["surco"], warehouseIds: ["stock"] })).toMatchObject({ success: true, data: { changed: false, placesChanged: true } });
    expect(deps.replaceAssignments).toHaveBeenCalledWith(access.companyId, eva.id, { branchIds: ["surco"], warehouseIds: [] });
    expect(deps.endAccountConnections).not.toHaveBeenCalled();
    expect(deps.saveMember).not.toHaveBeenCalled();
  });

  test("an administrator keeps no places", async () => {
    const deps = accessDependencies();
    await change(deps, "admin", { branchIds: ["main"] });
    expect(deps.replaceAssignments).toHaveBeenCalledWith(access.companyId, eva.id, { branchIds: [], warehouseIds: [] });
    expect(deps.endAccountConnections).toHaveBeenCalledOnce();
  });

  test("with the feature off places are not asked and nobody becomes almacenero", async () => {
    const deps = accessDependencies({ branchIds: ["surco"], warehouseIds: [] });
    expect(await change(deps, "seller", {}, false)).toMatchObject({ success: true, data: { placesChanged: false } });
    expect(await change(deps, "warehouse_keeper", { warehouseIds: ["stock"] }, false)).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
    expect(deps.replaceAssignments).not.toHaveBeenCalled();
  });
});
