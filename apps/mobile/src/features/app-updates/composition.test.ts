import { err, ok } from "@shared/functional";
import type { appUpdates } from "./composition";

const mockDownload = jest.fn();
jest.mock("@mobile/features/app-updates/infrastructure/updates-gateway", () => ({ download: () => mockDownload() }));

const started = () => {
  let operations: typeof appUpdates | undefined;
  jest.isolateModules(() => { operations = jest.requireActual<typeof import("./composition")>("./composition").appUpdates; });
  return operations!;
};

beforeEach(() => { mockDownload.mockReset(); });

test("looks again on the next foreground after opening without network", async () => {
  mockDownload.mockResolvedValueOnce(err({ code: "UPDATE_UNAVAILABLE", message: "no" })).mockResolvedValue(ok("none"));
  const updates = started();
  await updates.downloadNewerVersion();
  await updates.downloadNewerVersion();
  await updates.downloadNewerVersion();
  expect(mockDownload).toHaveBeenCalledTimes(2);
});

test("joins the download in progress instead of starting another one", async () => {
  let finish = () => {};
  mockDownload.mockReturnValue(new Promise((resolve) => { finish = () => resolve(ok("downloaded")); }));
  const updates = started();
  const first = updates.downloadNewerVersion();
  expect(updates.downloadNewerVersion()).toBe(first);
  finish();
  await first;
  expect(mockDownload).toHaveBeenCalledTimes(1);
});

test("counts the opening for as long as the runtime lives", () => {
  const updates = started();
  expect(updates.openedBefore()).toBe(false);
  updates.noteOpening();
  expect(updates.openedBefore()).toBe(true);
  expect(started().openedBefore()).toBe(false);
});
