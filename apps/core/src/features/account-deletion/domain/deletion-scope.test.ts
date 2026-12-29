import { expect, test } from "vitest";
import type { UserId } from "@shared/identity";
import type { Member } from "@core/src/features/team/domain/team-change";
import { deletionScopeOf } from "@core/src/features/account-deletion/domain/deletion-scope";
import { membershipNotices } from "@core/src/features/account-deletion/domain/deletion-preview";

const member = (id: string, role: Member["role"], active = true): Member => ({ id: id as UserId, name: id, email: `${id}@example.test`, role, active });
const rosa = member("rosa", "admin");
const luis = member("luis", "seller");
const scope = (person: Member, members: readonly Member[]) => deletionScopeOf(person.id, members);

test("the only active administrator deletes the whole business", () => {
  expect(scope(rosa, [rosa])).toBe("company");
  expect(scope(rosa, [rosa, luis])).toBe("company");
  expect(scope(luis, [rosa, luis])).toBe("membership");
});

test("an administrator with another active one deletes only their account", () => {
  expect(scope(rosa, [rosa, member("marta", "admin"), luis])).toBe("membership");
});

test("a deactivated administrator neither counts as active nor deletes the business", () => {
  const marta = member("marta", "admin", false);
  expect(scope(rosa, [rosa, marta])).toBe("company");
  expect(scope(marta, [rosa, marta])).toBe("membership");
});

test("tells only an active person what stops on their phone", () => {
  const facts = { hasAssistants: true, offersPaymentReader: (country: string) => country === "PE" };
  expect(membershipNotices(rosa, { country: "PE" }, facts)).toEqual({ otherAdministrator: true, attendsChats: true, readsPayments: true, assistants: true });
  expect(membershipNotices(luis, { country: "PE" }, { ...facts, hasAssistants: false })).toEqual({ otherAdministrator: false, attendsChats: true, readsPayments: false, assistants: false });
  expect(membershipNotices(member("eva", "warehouse_keeper"), { country: "PE" }, facts).attendsChats).toBe(false);
  expect(membershipNotices(member("marta", "admin", false), { country: "PE" }, facts)).toEqual({ otherAdministrator: false, attendsChats: false, readsPayments: false, assistants: false });
});
