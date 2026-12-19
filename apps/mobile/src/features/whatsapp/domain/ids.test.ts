import { parseAccountId, parseChatId, parseInboxSequence, parseMessageDraft, parsePhoneId, parseImageReference, parseNativeMessageId } from "@mobile/features/whatsapp/domain/ids";

test("parseLid accepts <n>@lid and rejects phone JIDs, empty values and other suffixes", () => {
  for (const parse of [parseAccountId, parseChatId]) {
    expect(parse("123@lid")).toEqual({ success: true, data: "123@lid" });
    for (const value of ["123@s.whatsapp.net", "", "@lid", "abc@lid", "123@lid.x", "123@g.us"])
      expect(parse(value)).toMatchObject({ success: false, error: { code: "INVALID_ID" } });
  }
  expect(parseAccountId("x", "accountId")).toMatchObject({ error: { field: "accountId" } });
});

test("native message and image ids are accepted only with their versioned prefix", () => {
  expect(parseNativeMessageId("wa-message:v1:WyIxQGxpZCJd")).toMatchObject({ success: true });
  expect(parseNativeMessageId("wa-message:v2:abc")).toMatchObject({ success: false });
  expect(parseNativeMessageId("wa-message:v1:")).toMatchObject({ success: false });
  expect(parseImageReference("wa-image:v1:abc")).toMatchObject({ success: true });
  expect(parseImageReference("wa-image:v1:")).toMatchObject({ success: false });
  expect(parseImageReference("abc")).toMatchObject({ success: false });
});

test("a phone id is a phone JID and never a LID", () => {
  expect(parsePhoneId("51999888777@s.whatsapp.net")).toMatchObject({ success: true });
  for (const value of ["51999@lid", "@s.whatsapp.net", "abc@s.whatsapp.net", ""]) expect(parsePhoneId(value)).toMatchObject({ success: false, error: { code: "INVALID_ID" } });
});

test("a draft is accepted only with its versioned prefix and within 64 KiB", () => {
  expect(parseMessageDraft("wa-draft:v1:YWJj_-")).toMatchObject({ success: true });
  for (const value of ["wa-draft:v1:", "wa-draft:v2:abc", "abc", "wa-draft:v1:a b"]) expect(parseMessageDraft(value)).toMatchObject({ success: false });
  expect(parseMessageDraft(`wa-draft:v1:${"a".repeat(64 * 1024)}`)).toMatchObject({ success: false });
});

test("an inbox sequence is a positive safe integer", () => {
  expect(parseInboxSequence(1)).toMatchObject({ success: true, data: 1 });
  for (const value of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) expect(parseInboxSequence(value)).toMatchObject({ success: false });
});
