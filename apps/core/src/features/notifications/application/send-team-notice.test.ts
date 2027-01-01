import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { NoticeLocale, PushDevice } from "@core/src/features/notifications/domain/push-device";
import type { PushSendError } from "@core/src/features/notifications/application/send-chat-message-notice";
import { sendTeamNotice, type SendTeamNoticeDependencies } from "@core/src/features/notifications/application/send-team-notice";

const device = (id: string, locale: NoticeLocale = "es") => ({ id, locale, token: id }) as unknown as PushDevice;
const failure = (code: PushSendError["code"], retryable = false) => err({ code, message: code, retryable });
const input = { companyId: "company", noticeId: "notice" };

function dependencies(over: Partial<SendTeamNoticeDependencies> = {}) {
  return {
    claimNotice: vi.fn(async () => ok({ content: { kind: "document_to_send" } })),
    describeNotice: vi.fn(async (_claim, locale: NoticeLocale) => ok({ title: locale, body: "b", data: {}, groupKey: "g" })),
    releaseNotice: vi.fn(async () => ok(null)),
    findDevices: vi.fn(async () => ok([device("a"), device("b", "pt-BR"), device("c")])),
    removeDevice: vi.fn(async () => ok(null)),
    ...over,
    sendPush: vi.fn<SendTeamNoticeDependencies["sendPush"]>(over.sendPush ?? (async () => ok(null))),
  } satisfies SendTeamNoticeDependencies;
}

describe("sendTeamNotice", () => {
  test("sends it once to each phone, describing it once per language", async () => {
    const deps = dependencies();
    expect(await sendTeamNotice(input, deps)).toEqual(ok({ status: "sent", devices: 3 }));
    expect(deps.describeNotice).toHaveBeenCalledTimes(2);
    expect(deps.sendPush.mock.calls.map(([to, notice]) => [to.token, notice.title])).toEqual([["a", "es"], ["b", "pt-BR"], ["c", "es"]]);
    expect(deps.releaseNotice).not.toHaveBeenCalled();
  });

  test("sends nothing for a notice already taken", async () => {
    const deps = dependencies({ claimNotice: async () => ok(null) });
    expect(await sendTeamNotice(input, deps)).toEqual(ok({ status: "dropped", reason: "already_sent" }));
    expect(deps.sendPush).not.toHaveBeenCalled();
  });

  test("releases the notice when the provider fails for every phone", async () => {
    const deps = dependencies({ sendPush: async () => failure("PROVIDER_UNAVAILABLE", true) });
    expect(await sendTeamNotice(input, deps)).toMatchObject({ success: false, error: { code: "PROVIDER_UNAVAILABLE", retryable: true } });
    expect(deps.releaseNotice).toHaveBeenCalledWith("notice");
  });

  test("gives a phone that failed for a moment a second attempt", async () => {
    let failed = false;
    const deps = dependencies({ sendPush: async (to) => {
      if (to.token !== "b" || failed) return ok(null);
      failed = true;
      return failure("PROVIDER_UNAVAILABLE", true);
    } });
    expect(await sendTeamNotice(input, deps)).toEqual(ok({ status: "sent", devices: 3 }));
    expect(deps.sendPush.mock.calls.map(([to]) => to.token)).toEqual(["a", "b", "c", "b"]);
  });

  test("releases the notice once when every phone fails twice", async () => {
    const deps = dependencies({ sendPush: async () => failure("PROVIDER_UNAVAILABLE", true) });
    await sendTeamNotice(input, deps);
    expect(deps.sendPush).toHaveBeenCalledTimes(6);
    expect(deps.releaseNotice).toHaveBeenCalledTimes(1);
  });

  test("keeps the notice and does not repeat a send with no answer", async () => {
    const deps = dependencies({ sendPush: async () => failure("SEND_TIMEOUT") });
    expect(await sendTeamNotice(input, deps)).toEqual(ok({ status: "dropped", reason: "timeout" }));
    expect(deps.sendPush).toHaveBeenCalledTimes(3);
    expect(deps.releaseNotice).not.toHaveBeenCalled();
  });

  test.each(["ok", "SEND_TIMEOUT"] as const)("keeps the notice when one phone may have it (%s) and another fails", async (first) => {
    const deps = dependencies({ sendPush: async (to) => to.token === "a" ? (first === "ok" ? ok(null) : failure(first)) : failure("PROVIDER_UNAVAILABLE", true) });
    expect(await sendTeamNotice(input, deps)).toMatchObject({ success: true });
    expect(deps.releaseNotice).not.toHaveBeenCalled();
  });

  test("removes the phones that are no longer registered", async () => {
    const deps = dependencies({ sendPush: async () => failure("DEVICE_NOT_REGISTERED") });
    expect(await sendTeamNotice(input, deps)).toEqual(ok({ status: "dropped", reason: "device_not_registered" }));
    expect(deps.removeDevice).toHaveBeenCalledTimes(3);
  });

  test("keeps a notice whose kind it cannot describe, and sends nothing", async () => {
    const deps = dependencies({ describeNotice: async () => err({ code: "NOTICE_NOT_SUPPORTED", message: "no text", retryable: false }) });
    expect(await sendTeamNotice(input, deps)).toMatchObject({ success: false, error: { code: "NOTICE_NOT_SUPPORTED", retryable: false } });
    expect(deps.sendPush).not.toHaveBeenCalled();
    expect(deps.releaseNotice).not.toHaveBeenCalled();
  });

  test("releases the notice when it cannot be described for now", async () => {
    const deps = dependencies({ describeNotice: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) });
    expect(await sendTeamNotice(input, deps)).toMatchObject({ success: false, error: { retryable: true } });
    expect(deps.releaseNotice).toHaveBeenCalledWith("notice");
  });
});
