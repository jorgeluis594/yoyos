import { err, ok } from "@shared/functional";
import { applyDownloadedUpdate } from "./apply-downloaded-update";

test("restarts with the downloaded update when the app is opened", async () => {
  const restart = jest.fn(async () => ok(null));
  expect(await applyDownloadedUpdate({ hasDownloadedUpdate: () => true, restart })).toEqual(ok("restarting"));
  expect(restart).toHaveBeenCalledTimes(1);
});

test("opens the current version when there is no downloaded update", async () => {
  const restart = jest.fn(async () => ok(null));
  expect(await applyDownloadedUpdate({ hasDownloadedUpdate: () => false, restart })).toEqual(ok("current"));
  expect(restart).not.toHaveBeenCalled();
});

test("opens the current version when the restart fails", async () => {
  const failure = err({ code: "UPDATE_UNAVAILABLE" as const, message: "no" });
  expect(await applyDownloadedUpdate({ hasDownloadedUpdate: () => true, restart: async () => failure })).toEqual(failure);
});
