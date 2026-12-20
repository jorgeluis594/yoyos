import { expect, test } from "vitest";
import { parseContactPhone, parseContactUsername } from "@core/src/features/contacts/domain/contact";

test("parses a username of 1 to 64 bytes without spaces or leading at sign", () => {
  expect(parseContactUsername("carla.rios")).toEqual({ success: true, data: "carla.rios" });
  expect(parseContactUsername("a".repeat(64)).success).toBe(true);
  for (const raw of ["", "a".repeat(65), "ñ".repeat(33), "@carla", "carla rios", "carla\trios"]) expect(parseContactUsername(raw).success).toBe(false);
});

test("parses a contact phone in international format only", () => {
  expect(parseContactPhone("+51987654321")).toEqual({ success: true, data: "+51987654321" });
  for (const raw of ["51987654321", "+0123"]) expect(parseContactPhone(raw).success).toBe(false);
});
