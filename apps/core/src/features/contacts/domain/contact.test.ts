import { expect, test } from "vitest";
import { parseContactUsername } from "@core/src/features/contacts/domain/contact";

test("parses a username of 1 to 64 bytes without spaces or leading at sign", () => {
  expect(parseContactUsername("carla.rios")).toEqual({ success: true, data: "carla.rios" });
  expect(parseContactUsername("a".repeat(64)).success).toBe(true);
  for (const raw of ["", "a".repeat(65), "ñ".repeat(33), "@carla", "carla rios", "carla\trios"]) expect(parseContactUsername(raw).success).toBe(false);
});
