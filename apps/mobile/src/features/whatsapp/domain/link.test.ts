import { assignLink, placementsByAccount, type WhatsAppLink } from "@mobile/features/whatsapp/domain/link";
import type { CompanyId, LinkId, UserId, WhatsAppAccountId } from "@mobile/features/whatsapp/domain/ids";

const account = "1@lid" as WhatsAppAccountId;
const link = (id: string, accountId: string | null, ended = false): WhatsAppLink => ({
  id: id as LinkId, companyId: "c" as CompanyId, linkedByUserId: "u" as UserId,
  accountId: accountId as WhatsAppAccountId | null, phoneNumber: null, numberCheckedAt: new Date(0), startedAt: new Date(0), endedAt: ended ? new Date(1) : null,
});

test("returns the existing link already assigned to the account", () => {
  const assigned = link("a", "1@lid");
  expect(assignLink([link("b", null), assigned], account)).toEqual({ kind: "existing", link: assigned });
});

test("prefers an ended link of the same account over claiming the active one", () => {
  const ended = link("old", "1@lid", true);
  expect(assignLink([link("active", null), ended], account)).toEqual({ kind: "existing", link: ended });
});

test("claims the active link that has no account yet", () => {
  const active = link("active", null);
  expect(assignLink([link("ended", "2@lid", true), active], account)).toEqual({ kind: "claim", link: active });
});

test("returns orphan when the active link belongs to another account", () => {
  expect(assignLink([link("active", "2@lid")], account)).toEqual({ kind: "orphan" });
});

test("returns orphan when there are no links", () => {
  expect(assignLink([], account)).toEqual({ kind: "orphan" });
  expect(assignLink([link("ended", null, true)], account)).toEqual({ kind: "orphan" });
});

test("placementsByAccount claims only for the account that takes the active link", () => {
  const active = link("active", null);
  const placements = placementsByAccount([active], ["1@lid", "2@lid", "1@lid"] as WhatsAppAccountId[]);
  expect(placements.get("1@lid" as WhatsAppAccountId)).toEqual({ kind: "linked", link: active, claim: true });
  expect(placements.get("2@lid" as WhatsAppAccountId)).toEqual({ kind: "orphan" });
  expect(placements.size).toBe(2);
});

test("placementsByAccount places an account under its existing link without claiming and an unknown one as orphan", () => {
  const assigned = link("a", "1@lid", true);
  const placements = placementsByAccount([assigned], ["1@lid", "9@lid"] as WhatsAppAccountId[]);
  expect(placements.get("1@lid" as WhatsAppAccountId)).toEqual({ kind: "linked", link: assigned, claim: false });
  expect(placements.get("9@lid" as WhatsAppAccountId)).toEqual({ kind: "orphan" });
});
