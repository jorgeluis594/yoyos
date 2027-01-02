import { expect, test } from "vitest";
import { chatSearch } from "@core/src/features/inbox/domain/chat-search";

test("a term of digits and the signs of a number searches the number, anything else the name", () => {
  expect(chatSearch("+51 (987) 654-321")).toEqual({ kind: "phone", digits: "51987654321" });
  expect(chatSearch(" nunez ")).toEqual({ kind: "name", term: "nunez" });
  expect(chatSearch("carla2")).toEqual({ kind: "name", term: "carla2" });
  expect([chatSearch("  "), chatSearch(null)]).toEqual([null, null]);
});
