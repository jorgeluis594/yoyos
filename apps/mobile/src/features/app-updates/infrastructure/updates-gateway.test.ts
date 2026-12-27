import { requireOptionalNativeModule } from "expo";
import * as Updates from "expo-updates";
import { currentVersion, download, restart } from "./updates-gateway";

jest.mock("expo-application", () => ({ nativeApplicationVersion: "1.0.0", nativeBuildVersion: "11" }));
jest.mock("expo-updates", () => ({ isEnabled: true, isEmbeddedLaunch: false, createdAt: new Date("2026-12-26T19:32:00Z"), checkForUpdateAsync: jest.fn(), fetchUpdateAsync: jest.fn() }));
jest.mock("expo", () => ({ requireOptionalNativeModule: jest.fn() }));
const nativeModule = jest.mocked(requireOptionalNativeModule);
const check = jest.mocked(Updates.checkForUpdateAsync);
const fetchUpdate = jest.mocked(Updates.fetchUpdateAsync);

beforeEach(() => { jest.resetAllMocks(); });

test("reports the update service as unavailable without network", async () => {
  check.mockRejectedValue(new Error("Failed to check for update"));
  expect(await download()).toMatchObject({ success: false, error: { code: "UPDATE_UNAVAILABLE" } });
});

test("downloads the return to the version inside the APK although no update is available", async () => {
  check.mockResolvedValue({ isAvailable: false, isRollBackToEmbedded: true, manifest: undefined, reason: undefined });
  fetchUpdate.mockResolvedValue({ isNew: false, isRollBackToEmbedded: true, manifest: undefined });
  expect(await download()).toEqual({ success: true, data: "downloaded" });
  expect(fetchUpdate).toHaveBeenCalledTimes(1);
});

test("does not fetch when the check offers nothing, as for an update that already crashed", async () => {
  check.mockResolvedValue({ isAvailable: false, isRollBackToEmbedded: false, manifest: undefined, reason: "updatePreviouslyFailed" as Updates.UpdateCheckResultNotAvailableReason });
  expect(await download()).toEqual({ success: true, data: "none" });
  expect(fetchUpdate).not.toHaveBeenCalled();
});

test("restarts the app's process through the native module", async () => {
  const native = { restart: jest.fn(async () => {}) };
  nativeModule.mockReturnValue(native);
  expect(await restart()).toEqual({ success: true, data: null });
  expect(nativeModule).toHaveBeenCalledWith("AppRestart");
  expect(native.restart).toHaveBeenCalledTimes(1);
});

test("reports the restart as unavailable when the module is missing or rejects", async () => {
  const failure = { success: false, error: { code: "UPDATE_UNAVAILABLE" } };
  nativeModule.mockReturnValue(null);
  expect(await restart()).toMatchObject(failure);
  nativeModule.mockReturnValue({ restart: async () => { throw new Error("no activity"); } });
  expect(await restart()).toMatchObject(failure);
});

test("an update keeps the number of the installed APK and adds its own date", () => {
  expect(currentVersion()).toEqual({ kind: "updated", version: "1.0.0", publishedAt: new Date("2026-12-26T19:32:00Z") });
});
