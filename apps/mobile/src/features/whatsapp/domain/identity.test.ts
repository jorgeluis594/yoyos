import { fromContactProfiles, fromIdentityMappings, phoneOfPhoneId } from "@mobile/features/whatsapp/domain/identity";

const pairs = [{ phoneId: "51999@s.whatsapp.net", lid: "2@lid" }, { phoneId: "51888@s.whatsapp.net", lid: "3@lid" }];

test("maps every pair of an entry to a mapping of the entry's account", () => {
  expect(fromIdentityMappings("1@lid", pairs)).toEqual({ success: true, data: [
    { accountId: "1@lid", phoneId: "51999@s.whatsapp.net", chatId: "2@lid" },
    { accountId: "1@lid", phoneId: "51888@s.whatsapp.net", chatId: "3@lid" },
  ] });
});

test("one invalid pair or account invalidates the whole entry", () => {
  expect(fromIdentityMappings("1@lid", [...pairs, { phoneId: "2@lid", lid: "3@lid" }])).toMatchObject({ success: false, error: { code: "INVALID_ID" } });
  expect(fromIdentityMappings("1@lid", [{ phoneId: "51999@s.whatsapp.net", lid: "51999@s.whatsapp.net" }])).toMatchObject({ success: false });
  expect(fromIdentityMappings("1@s.whatsapp.net", pairs)).toMatchObject({ success: false });
});

test("maps a phone id to an international number and ignores an invalid one", () => {
  expect(phoneOfPhoneId("51987654321@s.whatsapp.net")).toBe("+51987654321");
  expect(phoneOfPhoneId("0123@s.whatsapp.net")).toBeNull();
  expect(phoneOfPhoneId("123@s.whatsapp.net")).toBeNull();
  expect(phoneOfPhoneId("51987654321@lid")).toBeNull();
});

test("maps every profile of an entry and rejects an invalid chat id", () => {
  expect(fromContactProfiles("1@lid", [{ chatId: "2@lid", username: "carla" }])).toEqual({ success: true, data: [{ accountId: "1@lid", chatId: "2@lid", username: "carla" }] });
  expect(fromContactProfiles("1@lid", [{ chatId: "51999@s.whatsapp.net", username: "carla" }])).toMatchObject({ success: false });
});
