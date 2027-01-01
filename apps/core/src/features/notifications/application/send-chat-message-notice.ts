import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { NoticeLocale, PushDevice, PushDeviceId } from "@core/src/features/notifications/domain/push-device";
import type { NoticeRecipients } from "@core/src/features/orders/domain/seller-notice";

/** What orders hands over when it claims a notice. Notifications never looks inside `notice`, except for its kind in logs. */
export type NoticeClaim = Readonly<{ messageId: string; chatId: string; recipients: NoticeRecipients; notice: Readonly<{ kind: string }> }>;
export type RenderedNotice = Readonly<{ title: string; body: string; data: Readonly<Record<string, unknown>>; groupKey: string }>;

export type NoticeError = Readonly<{ code: string; message: string; retryable?: boolean }>;
export type PushSendError = Readonly<{ code: "DEVICE_NOT_REGISTERED" | "PROVIDER_UNAVAILABLE" | "PROVIDER_REJECTED" | "SEND_TIMEOUT"; message: string; retryable: boolean }>;

export type SendChatMessageNoticeDependencies<Claim extends NoticeClaim = NoticeClaim> = Readonly<{
  /** `null` when the notice was already sent or none is due. */
  claimNotice: (messageId: string) => Promise<Result<Claim | null, NoticeError>>;
  describeNotice: (claim: Claim, locale: NoticeLocale) => Promise<Result<RenderedNotice, NoticeError>>;
  releaseNotice: (messageId: string) => Promise<Result<null, NoticeError>>;
  /** Joins the session (unexpired) to its user's company; `null` when there is no device for that company. */
  findDeviceForSession: (sessionId: string, companyId: string) => Promise<Result<PushDevice | null, NoticeError>>;
  /** Every device with an unexpired session whose user attends chats of the company now. */
  findAttendingDevices: (companyId: string) => Promise<Result<readonly PushDevice[], NoticeError>>;
  sendPush: (device: PushDevice, notice: RenderedNotice, signal: AbortSignal) => Promise<Result<null, PushSendError>>;
  removeDevice: (deviceId: PushDeviceId) => Promise<Result<null, NoticeError>>;
  onSent?: (event: Readonly<{ noticeKind: string; durationMs: number; devices: number; failedDevices: number }>) => void;
}>;

export type SendChatMessageNoticeOutcome =
  | Readonly<{ status: "sent" }>
  | Readonly<{ status: "dropped"; reason: "already_sent" | "no_device" | "device_not_registered" | "provider_rejected" | "timeout" }>;

export type SendChatMessageNoticeError = Readonly<{ code: string; message: string; retryable: boolean }>;

export const noticeSendTimeoutMs = 10_000;

const retryable = (error: NoticeError): SendChatMessageNoticeError => ({ code: error.code, message: error.message, retryable: error.retryable ?? true });

/** A phone that fails in a way that may pass gets one more attempt in the same run. A send with no answer is not repeated: it may have arrived. */
export async function sendWithSecondAttempt(send: () => Promise<Result<null, PushSendError>>): Promise<Result<null, PushSendError>> {
  const first = await send();
  return !first.success && first.error.retryable ? send() : first;
}

export async function sendChatMessageNotice<Claim extends NoticeClaim>(
  input: Readonly<{ companyId: string; messageId: string }>,
  _context: Readonly<{ attempt: number }>,
  deps: SendChatMessageNoticeDependencies<Claim>,
): Promise<Result<SendChatMessageNoticeOutcome, SendChatMessageNoticeError>> {
  const claimed = await deps.claimNotice(input.messageId);
  if (!claimed.success) return err(retryable(claimed.error));
  const claim = claimed.data;
  if (!claim) return ok({ status: "dropped", reason: "already_sent" });

  // From here the claim is taken: a failure before sending releases it so a retry can send the notice.
  // If the release itself fails the claim stays, and the retry then finds the notice claimed and drops it.
  const release = async (error: NoticeError) => {
    const released = await deps.releaseNotice(input.messageId);
    return err(retryable(released.success ? error : released.error));
  };
  const found = await findDevices(claim.recipients, input.companyId, deps);
  if (!found.success) return release(found.error);
  if (found.data.length === 0) return ok({ status: "dropped", reason: "no_device" });

  const rendered = await renderByLocale(claim, found.data, deps);
  if (!rendered.success) return release(rendered.error);

  const startedAt = Date.now();
  const send = (device: PushDevice) => deps.sendPush(device, rendered.data.get(device.locale)!, AbortSignal.timeout(noticeSendTimeoutMs));
  const deliveries = await Promise.all(found.data.map(async (device) => {
    // With several phones the claim is not released once one received it, so a failing one gets its second chance here.
    const sent = claim.recipients.kind === "attending" ? await sendWithSecondAttempt(() => send(device)) : await send(device);
    return { device, sent };
  }));
  const failures = deliveries.flatMap(({ device, sent }) => (sent.success ? [] : [{ device, error: sent.error }]));
  const delivered = deliveries.length - failures.length;
  if (delivered > 0) deps.onSent?.({ noticeKind: claim.notice.kind, durationMs: Date.now() - startedAt, devices: deliveries.length, failedDevices: failures.length });

  let removal: NoticeError | null = null;
  for (const { device, error } of failures) {
    if (error.code !== "DEVICE_NOT_REGISTERED") continue;
    const removed = await deps.removeDevice(device.id);
    if (!removed.success) removal = removed.error;
  }
  // No provider answer is an unknown outcome: the notice may have been delivered, so the claim stays and nothing is retried.
  const mayHaveArrived = delivered > 0 || failures.some(({ error }) => error.code === "SEND_TIMEOUT");
  const retried = failures.find(({ error }) => error.retryable && error.code !== "DEVICE_NOT_REGISTERED" && error.code !== "SEND_TIMEOUT");
  if (!mayHaveArrived && retried) return release(retried.error);
  if (removal) return err(retryable(removal));
  if (delivered > 0) return ok({ status: "sent" });
  const reason = failures.some(({ error }) => error.code === "SEND_TIMEOUT") ? "timeout"
    : failures.some(({ error }) => error.code !== "DEVICE_NOT_REGISTERED") ? "provider_rejected" : "device_not_registered";
  return ok({ status: "dropped", reason });
}

async function findDevices(recipients: NoticeRecipients, companyId: string,
  deps: Pick<SendChatMessageNoticeDependencies, "findDeviceForSession" | "findAttendingDevices">): Promise<Result<readonly PushDevice[], NoticeError>> {
  if (recipients.kind === "attending") return deps.findAttendingDevices(companyId);
  const found = await deps.findDeviceForSession(recipients.sessionId, companyId);
  return found.success ? ok(found.data ? [found.data] : []) : found;
}

/** The notice is written once for each language among the devices. */
async function renderByLocale<Claim extends NoticeClaim>(claim: Claim, devices: readonly PushDevice[],
  deps: SendChatMessageNoticeDependencies<Claim>): Promise<Result<ReadonlyMap<NoticeLocale, RenderedNotice>, NoticeError>> {
  const notices = new Map<NoticeLocale, RenderedNotice>();
  for (const locale of new Set(devices.map((device) => device.locale))) {
    const rendered = await deps.describeNotice(claim, locale);
    if (!rendered.success) return rendered;
    notices.set(locale, rendered.data);
  }
  return ok(notices);
}
