import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";
import { notificationReader } from "@mobile/modules/notification-reader";

jest.mock("expo", () => ({ requireOptionalNativeModule: jest.fn() }));
const optionalModule = requireOptionalNativeModule as jest.Mock;
const setPlatform = (os: string) => Object.defineProperty(Platform, "OS", { value: os, configurable: true });

const entry = {
  id: "3b241101-e2bb-5255-8243-cb1d4f5a0f6e",
  packageName: "com.example.wallet",
  title: "Yape!",
  text: "Juan te yapeó S/ 25",
  postedAt: 1_700_000_000_000,
  status: "pending",
};

beforeEach(() => {
  optionalModule.mockReset();
  setPlatform("android");
});

test("rejects a captured notification without an id from the native side", async () => {
  const { id: _id, ...withoutId } = entry;
  optionalModule.mockReturnValue({ listCaptured: jest.fn().mockResolvedValue([withoutId]) });
  await expect(notificationReader.listCaptured()).resolves.toMatchObject({
    success: false,
    error: { code: "INVALID_NATIVE_RESPONSE" },
  });
});

test("lists captured notifications validated from the native side", async () => {
  optionalModule.mockReturnValue({ listCaptured: jest.fn().mockResolvedValue([entry]) });
  await expect(notificationReader.listCaptured()).resolves.toEqual({ success: true, data: [entry] });
});

test("rejects an unknown entry status from the native side", async () => {
  optionalModule.mockReturnValue({ listCaptured: jest.fn().mockResolvedValue([{ ...entry, status: "x" }]) });
  await expect(notificationReader.listCaptured()).resolves.toMatchObject({ success: false });
});

test("answers unsupported on iOS and web without touching the native module", async () => {
  setPlatform("ios");
  await expect(notificationReader.isAccessGranted()).resolves.toMatchObject({ success: false, error: { code: "UNSUPPORTED" } });
  await expect(notificationReader.listCaptured()).resolves.toMatchObject({ success: false, error: { code: "UNSUPPORTED" } });
  expect(optionalModule).not.toHaveBeenCalled();
});

test("answers module unavailable when the native module is absent", async () => {
  optionalModule.mockReturnValue(null);
  await expect(notificationReader.clear()).resolves.toMatchObject({ success: false, error: { code: "MODULE_UNAVAILABLE" } });
});

test("opens the access settings and validates the answer", async () => {
  optionalModule.mockReturnValue({ openAccessSettings: jest.fn().mockResolvedValue("fallback_opened") });
  await expect(notificationReader.openAccessSettings()).resolves.toEqual({ success: true, data: "fallback_opened" });
  optionalModule.mockReturnValue({ openAccessSettings: jest.fn().mockResolvedValue("nope") });
  await expect(notificationReader.openAccessSettings()).resolves.toMatchObject({ success: false, error: { code: "INVALID_NATIVE_RESPONSE" } });
});

test("rejects invalid configuration before calling native", async () => {
  const configure = jest.fn().mockResolvedValue(undefined);
  optionalModule.mockReturnValue({ configure });
  await expect(
    notificationReader.configure({ enabled: true, ownerKey: "", packages: [], maxAgeMs: 0 }),
  ).resolves.toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(configure).not.toHaveBeenCalled();
});

test("passes configuration and failure marks to native", async () => {
  const configure = jest.fn().mockResolvedValue(undefined);
  const markFailed = jest.fn().mockResolvedValue(undefined);
  optionalModule.mockReturnValue({ configure, markFailed });
  const config = { enabled: true, ownerKey: "u:c", packages: ["com.example.wallet"], maxAgeMs: 3_600_000 };
  await expect(notificationReader.configure(config)).resolves.toEqual({ success: true, data: undefined });
  expect(configure).toHaveBeenCalledWith(true, "u:c", ["com.example.wallet"], 3_600_000);
  await notificationReader.markFailed([entry.id], "refused");
  expect(markFailed).toHaveBeenCalledWith([entry.id], "refused");
});

test("turns a native exception into NATIVE_CALL_FAILED", async () => {
  optionalModule.mockReturnValue({ clear: jest.fn().mockRejectedValue(new Error("boom")) });
  await expect(notificationReader.clear()).resolves.toMatchObject({ success: false, error: { code: "NATIVE_CALL_FAILED" } });
});
