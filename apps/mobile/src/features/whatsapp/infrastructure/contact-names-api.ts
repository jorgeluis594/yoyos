import { contactNamesResponseSchema, type ContactNamesRequest } from "@shared/contracts/contact-names";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ContactNamesApi } from "@mobile/features/whatsapp/application/ports";
import type { TransportError } from "@mobile/shared/application/transport-error";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

export function createContactNamesApi(request: Request): ContactNamesApi {
  return {
    async findContactNames(contacts) {
      if (contacts.length === 0) return ok([]);
      const body: ContactNamesRequest = { version: 1, contacts: contacts.map(({ accountId, chatId }) => ({ accountId, chatId })) };
      const raw = await request("/api/contacts/names", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!raw.success) return raw;
      const parsed = contactNamesResponseSchema.safeParse(raw.data);
      if (!parsed.success) return err({ code: "INVALID_RESPONSE", message: "Invalid contact names response" });
      return ok(parsed.data.contacts);
    },
  };
}
