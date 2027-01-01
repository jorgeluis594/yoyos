import { sendingAvailability, toWhatsAppStatus } from "@mobile/features/whatsapp/presentation/whatsapp-status";
import type { CompanyId, LinkId, UserId } from "@mobile/features/whatsapp/domain/ids";

const reception = { connection: "connected", accountId: null, qr: null, notice: null, lastError: null } as const;
const chats = { linkNumber: null, hasChats: false, numberNotice: null };
const link = (companyId: string) => ({ id: "l" as LinkId, companyId: companyId as CompanyId, linkedByUserId: "u" as UserId, accountId: null, phoneNumber: null, numberCheckedAt: new Date(0), startedAt: new Date(0), endedAt: null });

test("reports none, otherCompany or linked from the active link and the session company", () => {
  expect(toWhatsAppStatus({ activeLink: null, companyId: "c1", reception, ...chats, unsynced: 0 }).link).toBe("none");
  expect(toWhatsAppStatus({ activeLink: link("c2"), companyId: "c1", reception, ...chats, unsynced: 0 }).link).toBe("otherCompany");
  expect(toWhatsAppStatus({ activeLink: link("c1"), companyId: "c1", reception, ...chats, unsynced: 3 })).toMatchObject({ link: "linked", connection: "connected", unsynced: 3 });
});

test("availability blocks an expired, unlinked, other-company or other-number chat and allows connecting", () => {
  const status = { link: "linked", connection: "connected", accountId: "1@lid" as never } as const;
  const of = (changes: object = {}, chatAccountId: string | null = "1@lid", supported = true) => sendingAvailability({ ...status, ...changes }, chatAccountId, supported);
  expect(of()).toEqual({ band: null, blocked: false });
  expect(of({}, null)).toEqual({ band: null, blocked: false });
  expect(of({ link: "none" }, "1@lid", false)).toEqual({ band: "unsupported", blocked: true });
  expect(of({ link: "none", connection: "sessionExpired" })).toEqual({ band: "not_linked", blocked: true });
  expect(of({ link: "otherCompany" })).toEqual({ band: "not_linked", blocked: true });
  expect(of({ connection: "sessionExpired", accountId: null })).toEqual({ band: "expired", blocked: true });
  expect(of({ connection: "disconnected", accountId: null })).toEqual({ band: "disconnected", blocked: false });
  for (const connection of ["connecting", "reconnecting", "awaitingQr"]) expect(of({ connection })).toEqual({ band: "connecting", blocked: false });
  expect(of({ accountId: null })).toEqual({ band: "connecting", blocked: false });
  expect(of({}, "2@lid")).toEqual({ band: "other_number", blocked: true });
  // The chat's number now receives through the official connection: nothing leaves, whatever this phone has linked.
  for (const changes of [{}, { link: "none" as const }, { connection: "sessionExpired" as const }]) {
    expect(sendingAvailability({ ...status, ...changes }, "1@lid", true, true)).toEqual({ band: "provider_number", blocked: true });
  }
});
