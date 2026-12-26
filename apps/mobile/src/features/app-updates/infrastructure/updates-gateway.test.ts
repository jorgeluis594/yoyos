import * as Updates from "expo-updates";
import { download } from "./updates-gateway";

jest.mock("expo-updates", () => ({ isEnabled: true, checkForUpdateAsync: jest.fn(), fetchUpdateAsync: jest.fn() }));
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
