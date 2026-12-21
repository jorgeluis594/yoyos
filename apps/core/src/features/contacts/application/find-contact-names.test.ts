import { describe, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { WhatsAppAccountId, WhatsAppChatId } from "@core/src/features/chats/domain/mobile-message";
import type { CustomerId } from "@core/src/features/contacts/domain/contact";
import { findContactNames, type ContactIdentity, type FindContactNamesDependencies } from "@core/src/features/contacts/application/find-contact-names";

const account = "1@lid" as WhatsAppAccountId;
const identity = (n: number): ContactIdentity => ({ accountId: account, chatId: `${n}@lid` as WhatsAppChatId });
const lucia = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as CustomerId;
const nameless = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as CustomerId;

function dependencies(overrides: Partial<FindContactNamesDependencies> = {}): FindContactNamesDependencies {
  return {
    findContacts: vi.fn(async () => ok([{ ...identity(10), customerId: lucia }, { ...identity(11), customerId: null }])),
    findCustomerNames: vi.fn(async () => ok(new Map<CustomerId, string | null>([[lucia, "Lucía Paredes"]]))),
    ...overrides,
  };
}

describe("findContactNames", () => {
  test("returns one name per known contact and null for a contact without customer", async () => {
    const deps = dependencies();
    const result = await findContactNames({ contacts: [identity(10), identity(11), identity(12)] }, deps);
    expect(result).toEqual(ok([{ ...identity(10), customerName: "Lucía Paredes" }, { ...identity(11), customerName: null }]));
    expect(deps.findCustomerNames).toHaveBeenCalledWith([lucia]);
  });

  test("returns null for a contact whose customer has no name", async () => {
    const deps = dependencies({
      findContacts: vi.fn(async () => ok([{ ...identity(10), customerId: nameless }])),
      findCustomerNames: vi.fn(async () => ok(new Map<CustomerId, string | null>([[nameless, null]]))),
    });
    expect(await findContactNames({ contacts: [identity(10)] }, deps)).toEqual(ok([{ ...identity(10), customerName: null }]));
  });

  test("rejects more than 500 contacts", async () => {
    const deps = dependencies();
    const result = await findContactNames({ contacts: Array.from({ length: 501 }, (_, index) => identity(index)) }, deps);
    expect(result).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
    expect(deps.findContacts).not.toHaveBeenCalled();
  });
});
