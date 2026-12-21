import { contactNamesResponseSchema, type ContactNamesRequest } from "@shared/contracts/contact-names";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

/** The customer name of a contact core knows; null when its customer has no name. */
export type ContactName = Readonly<{ accountId: string; chatId: string; customerName: string | null }>;

export function createContactNamesApi(request: Request) {
  return {
    /** Core accepts 1 to 500 contacts per call and leaves out the ones it does not know. */
    async findContactNames(contacts: readonly Readonly<{ accountId: string; chatId: string }>[]): Promise<Result<readonly ContactName[], TransportError>> {
      if (contacts.length === 0) return ok([]);
      const body: ContactNamesRequest = { version: 1, contacts: contacts.map(({ accountId, chatId }) => ({ accountId, chatId })) };
      const raw = await request("/api/contacts/names", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!raw.success) return raw;
      const parsed = contactNamesResponseSchema.safeParse(raw.data);
      if (!parsed.success) return err({ code: "INVALID_RESPONSE", message: "Invalid contact names response" });
      return ok(parsed.data.contacts);
    },
  } as const;
}

export type ContactNamesApi = ReturnType<typeof createContactNamesApi>;
