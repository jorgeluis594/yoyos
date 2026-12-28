import { err, ok } from "@shared/functional";
import { currentBranch, type Workplaces } from "@mobile/features/branches/domain/current-branch";
import { readCurrentBranch } from "./read-current-branch";

const branch = (id: string, sellsHere = true, isMain = false) => ({ id, name: id, isMain, sellsHere });
const places: Workplaces = { enabled: true, branches: [branch("main", true, true), branch("surco"), branch("other", false)] };
const options = [{ id: "main", name: "main" }, { id: "surco", name: "surco" }];
const deps = (remembered: string | null, read: Workplaces = places) => ({
  readPlaces: jest.fn(async () => ok(read)),
  readRemembered: jest.fn(async () => remembered),
  forgetRemembered: jest.fn(async () => undefined),
});

test("takes the remembered branch, else the only one, else the main one for an administrator, and otherwise asks", () => {
  expect(currentBranch(places, "surco", true)).toEqual({ kind: "at", branch: options[1], options });
  expect(currentBranch({ enabled: true, branches: [branch("surco")] }, null, false)).toMatchObject({ kind: "at", branch: { id: "surco" } });
  expect(currentBranch(places, null, true)).toMatchObject({ kind: "at", branch: { id: "main" } });
  expect(currentBranch(places, null, false)).toEqual({ kind: "ask", options });
  expect(currentBranch({ enabled: true, branches: [branch("other", false)] }, null, false)).toEqual({ kind: "none" });
  expect(currentBranch({ enabled: false, branches: [] }, "surco", true)).toEqual({ kind: "off" });
});

test("forgets a remembered branch that is no longer the person's", async () => {
  const gone = deps("other");
  expect(await readCurrentBranch({ account: "a", everyBranch: false }, gone)).toEqual(ok({ kind: "ask", options }));
  expect(gone.forgetRemembered).toHaveBeenCalledWith("a");
  const kept = deps("surco");
  await readCurrentBranch({ account: "a", everyBranch: false }, kept);
  expect(kept.forgetRemembered).not.toHaveBeenCalled();
});

test("without a reading of the places there is no branch", async () => {
  const failing = { ...deps("surco"), readPlaces: async () => err({ code: "NETWORK_ERROR", message: "offline" }) };
  expect(await readCurrentBranch({ account: "a", everyBranch: false }, failing)).toMatchObject({ success: false, error: { code: "PLACES_UNREADABLE" } });
  expect(failing.forgetRemembered).not.toHaveBeenCalled();
});
