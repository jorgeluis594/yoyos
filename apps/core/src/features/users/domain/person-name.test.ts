import { expect, test } from "vitest";
import { personName } from "@core/src/features/users/domain/person-name";

test("an empty stored name reads as a deleted account", () => {
  expect(personName("")).toEqual({ kind: "deleted" });
  expect(personName("Luis")).toEqual({ kind: "known", name: "Luis" });
});
