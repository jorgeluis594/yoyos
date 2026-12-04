import { afterEach, describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { registerPushDevice } from "@core/src/features/notifications/application/register-push-device";
import { sendChatMessageNotice } from "@core/src/features/notifications/application/send-chat-message-notice";
import { parseExpoPushToken } from "@core/src/features/notifications/domain/push-device";

afterEach(() => vi.useRealTimers());

const device = { id: "d1", locale: "es" } as never;
const claim = { messageId: "m1", chatId: "c1", sessionId: "s1", notice: { kind: "new_message" } };
const rendered = { title: "t", body: "b", data: {}, groupKey: "g" };
const down = { code: "DB_DOWN", message: "down" };

function deps(overrides: Record<string, unknown> = {}) {
  return {
    claimNotice: vi.fn(async () => ok(claim)), describeNotice: vi.fn(async () => ok(rendered)), releaseNotice: vi.fn(async () => ok(null)),
    findDeviceForSession: vi.fn(async () => ok(device)), sendPush: vi.fn(async () => ok(null)), removeDevice: vi.fn(async () => ok(null)), onSent: vi.fn(),
    ...overrides,
  } as never as Parameters<typeof sendChatMessageNotice>[2] & Record<string, ReturnType<typeof vi.fn>>;
}
const send = (d: Parameters<typeof sendChatMessageNotice>[2]) => sendChatMessageNotice({ companyId: "co", messageId: "m1" }, { attempt: 1 }, d);

describe("sending a chat message notice", () => {
  test("reports the kind and the measured duration of a sent notice", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const d = deps({ sendPush: vi.fn(async () => { vi.setSystemTime(1_250); return ok(null); }) });
    expect(await send(d)).toEqual({ success: true, data: { status: "sent" } });
    expect(d.onSent).toHaveBeenCalledWith({ noticeKind: "new_message", durationMs: 250 });
  });

  test("a failure to find the device or to describe the notice releases the claim and stays retryable", async () => {
    const noDevice = deps({ findDeviceForSession: vi.fn(async () => err(down)) });
    expect(await send(noDevice)).toEqual({ success: false, error: { ...down, retryable: true } });
    expect(noDevice.releaseNotice).toHaveBeenCalledWith("m1");
    expect(noDevice.sendPush).not.toHaveBeenCalled();
    const noText = deps({ describeNotice: vi.fn(async () => err({ ...down, retryable: false })) });
    expect(await send(noText)).toEqual({ success: false, error: { ...down, retryable: false } });
    expect(noText.releaseNotice).toHaveBeenCalledWith("m1");
    expect(noText.sendPush).not.toHaveBeenCalled();
  });

  test("a claim that cannot be taken is retryable and a notice already sent is dropped", async () => {
    expect(await send(deps({ claimNotice: vi.fn(async () => err(down)) }))).toEqual({ success: false, error: { ...down, retryable: true } });
    expect(await send(deps({ claimNotice: vi.fn(async () => ok(null)) }))).toEqual({ success: true, data: { status: "dropped", reason: "already_sent" } });
    expect(await send(deps({ findDeviceForSession: vi.fn(async () => ok(null)) }))).toEqual({ success: true, data: { status: "dropped", reason: "no_device" } });
  });

  test("provider answers decide between dropping, releasing and removing the device", async () => {
    const answer = (code: string, retryable: boolean) => deps({ sendPush: vi.fn(async () => err({ code, message: "m", retryable })) });
    const gone = answer("DEVICE_NOT_REGISTERED", false);
    expect(await send(gone)).toEqual({ success: true, data: { status: "dropped", reason: "device_not_registered" } });
    expect(gone.removeDevice).toHaveBeenCalledWith("d1");
    expect(await send(answer("SEND_TIMEOUT", true))).toEqual({ success: true, data: { status: "dropped", reason: "timeout" } });
    expect(await send(answer("PROVIDER_REJECTED", false))).toEqual({ success: true, data: { status: "dropped", reason: "provider_rejected" } });
    const unavailable = answer("PROVIDER_UNAVAILABLE", true);
    expect(await send(unavailable)).toEqual({ success: false, error: { code: "PROVIDER_UNAVAILABLE", message: "m", retryable: true } });
    expect(unavailable.releaseNotice).toHaveBeenCalledWith("m1");
    const stuck = deps({ sendPush: vi.fn(async () => err({ code: "DEVICE_NOT_REGISTERED", message: "m", retryable: false })), removeDevice: vi.fn(async () => err(down)) });
    expect(await send(stuck)).toEqual({ success: false, error: { ...down, retryable: true } });
  });
});

describe("registering a push device", () => {
  test("rejects a malformed token with the exact message and tells what was registered", async () => {
    const save = vi.fn(async () => ok({ moved: true }));
    const onRegistered = vi.fn();
    const access = { userId: "u1", sessionId: "s1" };
    const bad = await registerPushDevice({ token: "nope", platform: "ios", locale: "es" } as never, access, { save, onRegistered });
    expect(bad).toEqual({ success: false, error: { code: "INVALID_INPUT", message: "Invalid Expo push token" } });
    expect(parseExpoPushToken("nope")).toEqual({ success: false, error: { code: "INVALID_PUSH_TOKEN", message: "Invalid Expo push token" } });
    expect(save).not.toHaveBeenCalled();
    expect(await registerPushDevice({ token: "ExponentPushToken[abc]", platform: "android", locale: "en" } as never, access, { save, onRegistered })).toEqual({ success: true, data: null });
    expect(onRegistered).toHaveBeenCalledWith({ userId: "u1", platform: "android", locale: "en", moved: true });
  });
});
