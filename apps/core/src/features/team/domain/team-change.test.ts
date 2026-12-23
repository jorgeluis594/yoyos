import { describe, expect, test } from "vitest";
import type { UserId } from "@shared/identity";
import { applyMemberChange, type Member, type MemberChange } from "@core/src/features/team/domain/team-change";

const member = (id: string, role: Member["role"], active = true): Member => ({ id: id as UserId, name: id, email: `${id}@example.test`, role, active });
const change = (members: readonly Member[], actor: string, target: string, what: MemberChange) => {
  const result = applyMemberChange(members, actor as UserId, target as UserId, what);
  return result.success ? result.data : result.error.code;
};
const toSeller: MemberChange = { kind: "role", role: "seller" };
const deactivate: MemberChange = { kind: "access", active: false };

describe("applyMemberChange", () => {
  test("the last active administrator cannot be demoted or deactivated", () => {
    // Rosa was demoted by Luis while her own request to demote him waited.
    const members = [member("rosa", "seller"), member("luis", "admin"), member("eva", "admin", false)];
    expect(change(members, "rosa", "luis", toSeller)).toBe("LAST_ADMINISTRATOR");
    expect(change(members, "rosa", "luis", deactivate)).toBe("LAST_ADMINISTRATOR");
  });

  test("nobody changes their own access", () => {
    const members = [member("rosa", "admin"), member("luis", "admin")];
    expect(change(members, "rosa", "rosa", toSeller)).toBe("OWN_ACCESS");
    expect(change(members, "rosa", "rosa", deactivate)).toBe("OWN_ACCESS");
  });

  test("a person who is no longer administrator changes nothing", () => {
    const members = [member("rosa", "seller"), member("luis", "admin"), member("ana", "seller")];
    expect(change(members, "rosa", "ana", deactivate)).toBe("PERMISSION_DENIED");
    expect(change([member("rosa", "admin", false), ...members.slice(1)], "rosa", "ana", deactivate)).toBe("PERMISSION_DENIED");
  });

  test("repeating a change returns the same member", () => {
    const ana = member("ana", "seller", false);
    const members = [member("rosa", "admin"), ana];
    expect(change(members, "rosa", "ana", deactivate)).toEqual({ next: ana, changed: false });
    expect(change(members, "rosa", "ana", toSeller)).toEqual({ next: ana, changed: false });
  });

  test("changes a role or the access of another person, and refuses an unknown one", () => {
    const members = [member("rosa", "admin"), member("luis", "admin")];
    expect(change(members, "rosa", "luis", toSeller)).toEqual({ next: member("luis", "seller"), changed: true });
    expect(change(members, "rosa", "luis", deactivate)).toEqual({ next: member("luis", "admin", false), changed: true });
    expect(change(members, "rosa", "nobody", deactivate)).toBe("MEMBER_NOT_FOUND");
  });
});
