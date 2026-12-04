import { describe, expect, test } from "vitest";
import { ok } from "@shared/functional";
import { ensureWhatsAppContact } from "@core/src/features/contacts/application/ensure-whatsapp-contact";
import { validWhatsAppLid } from "@core/src/features/contacts/domain/contact";
import { parseCompanyId, parseImageId, parseStoreAppearance, parseUserId } from "@core/src/features/store-appearance/domain/store-appearance";

describe("WhatsApp contacts", () => {
  test("an identifier is digits followed by @lid, at most 128 characters", () => {
    expect(validWhatsAppLid("123@lid")).toBe(true);
    expect(validWhatsAppLid(`${"1".repeat(124)}@lid`)).toBe(true);
    expect(validWhatsAppLid(`${"1".repeat(125)}@lid`)).toBe(false);
    for (const value of ["x123@lid", "123@lid.evil", "123@lidx", "@lid", "123", " 123@lid", "123@lid\n"]) expect(validWhatsAppLid(value)).toBe(false);
  });

  test("stores a contact only when both the account and the contact identifiers are valid", async () => {
    const stored: unknown[] = [];
    const repository = { insertIfAbsent: async (input: unknown) => { stored.push(input); return ok({ id: "k1" } as never); } };
    const invalid = { success: false, error: { code: "INVALID_CONTACT", message: "Invalid contact" } };
    expect(await ensureWhatsAppContact({ companyId: "c", whatsappAccountId: "bad", whatsappLid: "2@lid" }, repository)).toEqual(invalid);
    expect(await ensureWhatsAppContact({ companyId: "c", whatsappAccountId: "1@lid", whatsappLid: "bad" }, repository)).toEqual(invalid);
    expect(await ensureWhatsAppContact({ companyId: "c", whatsappAccountId: "bad", whatsappLid: "bad" }, repository)).toEqual(invalid);
    expect(stored).toEqual([]);
    expect(await ensureWhatsAppContact({ companyId: "c", whatsappAccountId: "1@lid", whatsappLid: "2@lid" }, repository)).toEqual({ success: true, data: { id: "k1" } });
    expect(stored).toEqual([{ companyId: "c", whatsappAccountId: "1@lid", whatsappLid: "2@lid" }]);
  });
});

describe("store appearance identities", () => {
  const uuid = "00000000-0000-4000-8000-000000000001";
  const bad = (message: string, field: string) => ({ success: false, error: { code: "INVALID_STORE_APPEARANCE", message, invalidFields: [field] } });

  test("names the identity that is invalid", () => {
    expect(parseCompanyId(uuid)).toEqual({ success: true, data: uuid });
    expect(parseCompanyId("x")).toEqual(bad("Invalid company id", "companyId"));
    expect(parseImageId(uuid)).toEqual({ success: true, data: uuid });
    expect(parseImageId(5)).toEqual(bad("Invalid image id", "imageId"));
    expect(parseUserId("u1")).toEqual({ success: true, data: "u1" });
    expect(parseUserId("")).toEqual(bad("Invalid user id", "userId"));
  });

  test("lists each invalid or unknown field of an appearance once", () => {
    expect(parseStoreAppearance({ logoImageId: "nope", theme: "nope", extra: 1, other: 2 })).toEqual({ success: false,
      error: { code: "INVALID_STORE_APPEARANCE", message: "Invalid store appearance", invalidFields: ["logoImageId", "theme", "extra", "other"] } });
    expect(parseStoreAppearance(null)).toEqual({ success: false, error: { code: "INVALID_STORE_APPEARANCE", message: "Invalid store appearance", invalidFields: ["appearance"] } });
  });
});
