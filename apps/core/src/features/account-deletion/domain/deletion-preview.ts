import type { Country } from "@shared/country";
import { permissionsOf } from "@core/src/features/users";
import { managesTeam, type Member } from "@core/src/features/team";

export type DeletionPreview =
  | Readonly<{ scope: "account"; email: string }>
  | Readonly<{ scope: "membership"; email: string; companyName: string; otherAdministrator: boolean; attendsChats: boolean; readsPayments: boolean; assistants: boolean }>
  | Readonly<{ scope: "company"; email: string; companyName: string; otherPeople: boolean; taxDocuments: Readonly<{ any: boolean; unconfirmed: number }> }>;

export type MembershipNotices = Readonly<{ otherAdministrator: boolean; attendsChats: boolean; readsPayments: boolean; assistants: boolean }>;

/**
 * What stops for a business that continues without this person. A deactivated person runs nothing on their phone or
 * account, so they are told nothing.
 */
export function membershipNotices(person: Member, business: Readonly<{ country: Country }>,
  facts: Readonly<{ hasAssistants: boolean; offersPaymentReader: (country: Country) => boolean }>): MembershipNotices {
  const granted = person.active ? permissionsOf(person.role) : [];
  return {
    // Scope `membership` for an active administrator means that another one stays.
    otherAdministrator: managesTeam(person),
    attendsChats: granted.includes("chats.attend"),
    readsPayments: granted.includes("payment_reader.use") && facts.offersPaymentReader(business.country),
    assistants: person.active && facts.hasAssistants,
  };
}
