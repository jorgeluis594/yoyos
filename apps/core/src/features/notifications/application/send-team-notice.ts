import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { NoticeLocale, PushDevice, PushDeviceId } from "@core/src/features/notifications/domain/push-device";
import { noticeSendTimeoutMs, sendWithSecondAttempt, type NoticeError, type PushSendError, type RenderedNotice, type SendChatMessageNoticeError } from "@core/src/features/notifications/application/send-chat-message-notice";

/** What is handed over when a team notice is claimed. Notifications never looks inside, except for its kind in logs. */
export type TeamNoticeClaim = Readonly<{ content: Readonly<{ kind: string }> }>;

export type SendTeamNoticeDependencies<Claim extends TeamNoticeClaim = TeamNoticeClaim> = Readonly<{
  /** `null` when the notice was already sent or does not exist. */
  claimNotice: (noticeId: string) => Promise<Result<Claim | null, NoticeError>>;
  describeNotice: (claim: Claim, locale: NoticeLocale) => Promise<Result<RenderedNotice, NoticeError>>;
  releaseNotice: (noticeId: string) => Promise<Result<unknown, NoticeError>>;
  /** The phones of the people of the company who may receive it. */
  findDevices: (companyId: string, claim: TeamNoticeClaim) => Promise<Result<readonly PushDevice[], NoticeError>>;
  sendPush: (device: PushDevice, notice: RenderedNotice, signal: AbortSignal) => Promise<Result<null, PushSendError>>;
  removeDevice: (deviceId: PushDeviceId) => Promise<Result<null, NoticeError>>;
  onSent?: (event: Readonly<{ noticeKind: string; devices: number; failedDevices: number; durationMs: number }>) => void;
}>;

export type SendTeamNoticeOutcome =
  | Readonly<{ status: "sent"; devices: number }>
  | Readonly<{ status: "dropped"; reason: "already_sent" | "no_device" | "device_not_registered" | "provider_rejected" | "timeout" }>;

const retryable = (error: NoticeError): SendChatMessageNoticeError => ({ code: error.code, message: error.message, retryable: error.retryable ?? true });

/**
 * Sends one notice to every phone of the team, at most once to each: the claim is released only when no phone may have received it.
 * A kind that cannot be described keeps its claim, so the minute job does not bring it back for ever.
 */
export async function sendTeamNotice<Claim extends TeamNoticeClaim>(
  input: Readonly<{ companyId: string; noticeId: string }>,
  deps: SendTeamNoticeDependencies<Claim>,
): Promise<Result<SendTeamNoticeOutcome, SendChatMessageNoticeError>> {
  const claimed = await deps.claimNotice(input.noticeId);
  if (!claimed.success) return err(retryable(claimed.error));
  const claim = claimed.data;
  if (!claim) return ok({ status: "dropped", reason: "already_sent" });
  const release = async (error: NoticeError) => {
    const released = await deps.releaseNotice(input.noticeId);
    return err(retryable(released.success ? error : released.error));
  };

  const found = await deps.findDevices(input.companyId, claim);
  if (!found.success) return release(found.error);
  if (found.data.length === 0) return ok({ status: "dropped", reason: "no_device" });

  // Every language is written before the first send, so a failure here reaches no phone.
  const texts = new Map<NoticeLocale, RenderedNotice>();
  for (const locale of new Set(found.data.map((device) => device.locale))) {
    const rendered = await deps.describeNotice(claim, locale);
    if (!rendered.success) return rendered.error.retryable === false ? err(retryable(rendered.error)) : release(rendered.error);
    texts.set(locale, rendered.data);
  }

  const startedAt = Date.now();
  const results = await Promise.all(found.data.map(async (device) => {
    const sent = await sendWithSecondAttempt(() => deps.sendPush(device, texts.get(device.locale)!, AbortSignal.timeout(noticeSendTimeoutMs)));
    // A device that cannot be removed now is removed by a later notice: it must not repeat this one to the others.
    if (!sent.success && sent.error.code === "DEVICE_NOT_REGISTERED") await deps.removeDevice(device.id);
    return sent;
  }));
  const devices = results.filter((result) => result.success).length;
  if (devices > 0) {
    deps.onSent?.({ noticeKind: claim.content.kind, devices, failedDevices: results.length - devices, durationMs: Date.now() - startedAt });
    return ok({ status: "sent", devices });
  }
  const errors = results.flatMap((result) => result.success ? [] : [result.error]);
  // No provider answer is an unknown outcome: that phone may have received it.
  if (errors.some((error) => error.code === "SEND_TIMEOUT")) return ok({ status: "dropped", reason: "timeout" });
  const transient = errors.find((error) => error.retryable);
  if (transient) return release(transient);
  return ok({ status: "dropped", reason: errors.every((error) => error.code === "DEVICE_NOT_REGISTERED") ? "device_not_registered" : "provider_rejected" });
}
