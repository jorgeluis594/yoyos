import { expect, test } from "vitest";
import { chooseSaleBranch, readRememberedBranch } from "@core/src/features/branches/presentation/selected-branch-cookie";
import type { Branch } from "@core/src/features/branches/domain/branch";

const branch = (id: string) => ({ id, name: id }) as unknown as Branch;
const [main, surco, gamarra] = [branch("main"), branch("surco"), branch("gamarra")];
const places = { enabled: true, everyBranch: false, main, sellsIn: [surco, gamarra] };
const chosen = (remembered: string | null, patch: Partial<typeof places> = {}) => chooseSaleBranch("luis", remembered, { ...places, ...patch });

test("the web starts in the remembered branch and asks again when it was lost", () => {
  expect(chosen("surco")).toMatchObject({ kind: "branches", chosenId: "surco" });
  expect(chosen(null)).toMatchObject({ kind: "branches", chosenId: null, options: [{ id: "surco" }, { id: "gamarra" }] });
  expect(chosen("main")).toMatchObject({ chosenId: null });
});

test("one branch needs no choice and who has every branch starts in the main one", () => {
  expect(chosen(null, { sellsIn: [surco] })).toMatchObject({ chosenId: "surco" });
  expect(chosen(null, { sellsIn: [main, surco], everyBranch: true })).toMatchObject({ chosenId: "main" });
});

test("with the feature off there is nothing to choose, and without a branch nothing is assumed", () => {
  expect(chosen("surco", { enabled: false })).toEqual({ kind: "off" });
  expect(chosen("surco", { sellsIn: [] })).toEqual({ kind: "none" });
});

test("each account reads its own remembered branch", () => {
  const header = "theme=dark; yoyos_branch_rosa=surco; yoyos_branch_luis=gamarra";
  expect(readRememberedBranch(header, "luis")).toBe("gamarra");
  expect(readRememberedBranch(header, "ana")).toBeNull();
  expect(readRememberedBranch(null, "luis")).toBeNull();
});
