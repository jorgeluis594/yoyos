import { expect, test } from "vitest";
import { parseBuyerReplyDue } from "@core/src/features/automatic-replies/infrastructure/event-payloads";

const payload = { companyId: "0b8f6f0e-6f0a-4a55-9f4e-0a4f8f1c2d3e", chatId: "7c9e6679-7425-40de-944b-e07fc1f90ae7" };

test("the payload of a due reply names a company and a chat, and nothing else", () => {
  expect(parseBuyerReplyDue(payload)).toEqual({ success: true, data: payload });
  for (const invalid of [{ ...payload, chatId: "x" }, { companyId: payload.companyId }, { ...payload, extra: 1 }]) expect(parseBuyerReplyDue(invalid).success).toBe(false);
});
