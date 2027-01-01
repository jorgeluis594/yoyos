import { err, ok } from "@shared/functional";
import { getCompanyId, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { Result } from "@shared/result";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ClaimedNotice } from "@core/src/features/orders/domain/seller-notice";
import type { NoticeLocale } from "@core/src/features/orders/application/describe-chat-message-notice";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import type { EventHandler } from "@core/src/shared/events/application/contracts";
import { log } from "@core/src/shared/infrastructure/logger";
import { registerPushDevice, type PushDeviceAccess, type RegisterPushDeviceInput } from "@core/src/features/notifications/application/register-push-device";
import { unregisterPushDevice } from "@core/src/features/notifications/application/unregister-push-device";
import { sendChatMessageNotice, type NoticeError, type RenderedNotice, type SendChatMessageNoticeDependencies } from "@core/src/features/notifications/application/send-chat-message-notice";
import { createExpoGateway, createExpoPushSender, disabledPushSender } from "@core/src/features/notifications/infrastructure/expo-push-sender";
import { readNotificationsEnv, type NotificationsEnv } from "@core/src/features/notifications/infrastructure/notifications-env";
import { pushDeviceRepository } from "@core/src/features/notifications/infrastructure/push-device-repository";
import { openTeamNotice } from "@core/src/features/notifications/application/open-team-notice";
import { sendTeamNotice, type SendTeamNoticeDependencies } from "@core/src/features/notifications/application/send-team-notice";
import { teamNoticeDataSchema } from "@shared/contracts/seller-notices";
import { claimTeamNotice, findTeamNotice, releaseTeamNotice, type StoredTeamNotice } from "@core/src/features/automatic-replies/team-notice-composition";
import { findDocumentNumber } from "@core/src/features/invoicing/document-number-composition";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { TeamNoticeContent, TeamNoticeId } from "@core/src/features/orders/domain/team-notice";

export const pushDevices = {
  register: (input: RegisterPushDeviceInput, access: PushDeviceAccess) => registerPushDevice(input, access, {
    save: pushDeviceRepository.save,
    onRegistered: (event) => log.info({ event: "notifications_push_device_registered", ...event }, "notifications_push_device_registered"),
  }),
  unregister: (token: string) => unregisterPushDevice({ token }, { removeByToken: pushDeviceRepository.removeByToken }),
};

/** Needs the company context. */
export const teamNotices = {
  open: (noticeId: string) => openTeamNotice(noticeId, { findNotice: (id) => findTeamNotice(id as TeamNoticeId) }),
};

export function createPushSender(env: NotificationsEnv): SendChatMessageNoticeDependencies["sendPush"] {
  return env.PUSH_PROVIDER === "expo"
    ? createExpoPushSender(createExpoGateway(env.EXPO_ACCESS_TOKEN), { ttlSeconds: env.PUSH_NOTICE_TTL_SECONDS })
    : disabledPushSender;
}

/** The send handler's infrastructure half; the orders capabilities (claim, describe, release) come in `sendChatMessageNoticeHandler`. */
export function pushNoticeDependencies(env: NotificationsEnv = readNotificationsEnv()): Pick<SendChatMessageNoticeDependencies, "findDeviceForSession" | "findAttendingDevices" | "sendPush" | "removeDevice"> {
  return {
    findDeviceForSession: pushDeviceRepository.findForSession,
    findAttendingDevices: pushDeviceRepository.findAttending,
    sendPush: createPushSender(env),
    removeDevice: pushDeviceRepository.remove,
  };
}

export { sendChatMessageNotice };

/** What the handler needs from orders; `src/composition` supplies it so notifications does not depend on orders. */
export type NoticeOrders = Readonly<{
  claimChatMessageNotice: (messageId: ChatMessageId) => ReturnType<SendChatMessageNoticeDependencies<ClaimedNotice>["claimNotice"]>;
  describeChatMessageNotice: (claim: ClaimedNotice, locale: NoticeLocale) => ReturnType<SendChatMessageNoticeDependencies<ClaimedNotice>["describeNotice"]>;
  releaseChatMessageNotice: (messageId: ChatMessageId) => ReturnType<SendChatMessageNoticeDependencies["releaseNotice"]>;
}>;

/** Handler of `chat_message_processed`: claims the notice in orders, then sends it to the phone that registered the message, or to every phone that attends. */
export function createSendChatMessageNoticeHandler(
  infrastructure: Pick<SendChatMessageNoticeDependencies, "findDeviceForSession" | "findAttendingDevices" | "sendPush" | "removeDevice">,
  orders: NoticeOrders,
): EventHandler<AppEvents, "chat_message_processed"> {
  return (payload, _metadata, context) => withTenantIsolation(payload.companyId, async () => {
    const base = { companyId: payload.companyId, messageId: payload.messageId, attempt: context.attempt };
    const result = await sendChatMessageNotice<ClaimedNotice>(payload, { attempt: context.attempt }, {
      ...infrastructure,
      claimNotice: (messageId) => orders.claimChatMessageNotice(messageId as ChatMessageId),
      describeNotice: (claim, locale) => orders.describeChatMessageNotice(claim, locale),
      releaseNotice: (messageId) => orders.releaseChatMessageNotice(messageId as ChatMessageId),
      onSent: (sent) => log.info({ event: "notifications_notice_sent", ...base, ...sent }, "notifications_notice_sent"),
    });
    if (!result.success) return err(result.error);
    if (result.data.status === "dropped") log.info({ event: "notifications_notice_dropped", ...base, reason: result.data.reason }, "notifications_notice_dropped");
    return ok(undefined);
  });
}

/** What a team notice needs from orders, given by `src/composition` as `NoticeOrders` is. */
export type TeamNoticeOrders = Readonly<{
  findOrderNumbers: (ids: readonly OrderId[]) => Promise<Result<ReadonlyMap<OrderId, number>, NoticeError>>;
  /** Null for a kind without a text. */
  teamNoticeText: (content: TeamNoticeContent, locale: NoticeLocale,
    names: Readonly<{ orderNumber: number; document: Readonly<{ kind: "consumer" | "business"; number: string }> | null }>) => Readonly<{ title: string; body: string }> | null;
}>;

const notSupported: NoticeError = { code: "NOTICE_NOT_SUPPORTED", message: "This notice has no text", retryable: false };

async function describeTeamNotice(orders: TeamNoticeOrders, notice: StoredTeamNotice, locale: NoticeLocale): Promise<Result<RenderedNotice, NoticeError>> {
  const { orderId, content } = notice;
  if (!orderId) return err(notSupported);
  const numbers = await orders.findOrderNumbers([orderId]);
  if (!numbers.success) return numbers;
  let document = null;
  if (content.kind === "document_rejected" || content.kind === "document_to_send") {
    const found = await findDocumentNumber(content.data.saleDocumentId as string as SaleDocumentId);
    // Stored data that cannot be read will not be read later either: the notice keeps its claim.
    if (!found.success) return found.error.code === "INVALID_STORED_DATA" ? err({ ...found.error, retryable: false }) : found;
    document = found.data;
  }
  const orderNumber = numbers.data.get(orderId);
  const text = orderNumber === undefined ? null : orders.teamNoticeText(content, locale, { orderNumber, document });
  if (!text) return err(notSupported);
  const data = teamNoticeDataSchema.safeParse({ v: 1, companyId: getCompanyId(), teamNoticeId: notice.id });
  if (!data.success) return err({ code: "INVALID_NOTICE_DATA", message: "Invalid team notice data", retryable: false });
  return ok({ ...text, data: data.data, groupKey: notice.id });
}

/** Handler of `team_notice_due`: sends the notice to the phones of the people who issue documents. */
export function createSendTeamNoticeHandler(
  infrastructure: Pick<SendTeamNoticeDependencies, "findDevices" | "sendPush" | "removeDevice">,
  orders: TeamNoticeOrders,
): EventHandler<AppEvents, "team_notice_due"> {
  return (payload, _metadata, context) => withTenantIsolation(payload.companyId, async () => {
    const base = { companyId: payload.companyId, noticeId: payload.noticeId };
    const result = await sendTeamNotice<StoredTeamNotice>(payload, {
      ...infrastructure,
      claimNotice: (noticeId) => claimTeamNotice(noticeId as TeamNoticeId, new Date()),
      describeNotice: (notice, locale) => describeTeamNotice(orders, notice, locale),
      releaseNotice: (noticeId) => releaseTeamNotice(noticeId as TeamNoticeId),
      onSent: ({ noticeKind, ...sent }) => log.info({ event: "team_notice_sent", ...base, kind: noticeKind, ...sent }, "team_notice_sent"),
    });
    if (!result.success) return err(result.error);
    if (result.data.status === "dropped") log.info({ event: "team_notice_dropped", ...base, reason: result.data.reason, attempt: context.attempt }, "team_notice_dropped");
    return ok(undefined);
  });
}

export function teamNoticeDependencies(env: NotificationsEnv = readNotificationsEnv()): Pick<SendTeamNoticeDependencies, "findDevices" | "sendPush" | "removeDevice"> {
  return {
    findDevices: (companyId) => pushDeviceRepository.findForPermission(companyId, "sale_documents.issue"),
    sendPush: createPushSender(env),
    removeDevice: pushDeviceRepository.remove,
  };
}
