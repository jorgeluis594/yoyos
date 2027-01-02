import { z } from "zod";
import type { UserId } from "@shared/identity";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { EventBusError } from "@core/src/shared/events/application/contracts";
import type { ChatMessageProcessed, OrderCancelled, OrderDocumentDue, PaymentReported, TeamNoticeDue } from "@core/src/features/orders/application/events";
import type { TeamNoticeId } from "@core/src/features/orders/domain/team-notice";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import { isCompanyId, isOrderId, type CompanyId, type OrderId, type PaymentId } from "@core/src/features/orders/domain/order";

const schema = z.strictObject({ orderId: z.uuid(), companyId: z.uuid(), userId: z.string().min(1) });
export function parseOrderCancelled(input: unknown): Result<OrderCancelled, EventBusError> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return err({ code: "INVALID_EVENT", message: "Invalid order cancellation payload" });
  const { orderId, companyId, userId } = parsed.data;
  if (!isOrderId(orderId) || !isCompanyId(companyId))
    return err({ code: "INVALID_EVENT", message: "Invalid order cancellation payload" });
  return ok({ orderId, companyId, userId: userId as UserId });
}

const chatMessageProcessedSchema = z.strictObject({ companyId: z.uuid(), messageId: z.uuid() });
export function parseChatMessageProcessed(input: unknown): Result<ChatMessageProcessed, EventBusError> {
  const parsed = chatMessageProcessedSchema.safeParse(input);
  if (!parsed.success || !isCompanyId(parsed.data.companyId)) return err({ code: "INVALID_EVENT", message: "Invalid chat message processed payload" });
  return ok({ companyId: parsed.data.companyId, messageId: parsed.data.messageId as ChatMessageId });
}

const paymentReportedSchema = z.strictObject({ companyId: z.uuid(), orderId: z.uuid(), paymentId: z.uuid() });
export function parsePaymentReported(input: unknown): Result<PaymentReported, EventBusError> {
  const parsed = paymentReportedSchema.safeParse(input);
  if (!parsed.success) return err({ code: "INVALID_EVENT", message: "Invalid payment reported payload" });
  return ok({ companyId: parsed.data.companyId as CompanyId, orderId: parsed.data.orderId as OrderId, paymentId: parsed.data.paymentId as PaymentId });
}

const teamNoticeDueSchema = z.strictObject({ companyId: z.uuid(), noticeId: z.uuid() });
export function parseTeamNoticeDue(input: unknown): Result<TeamNoticeDue, EventBusError> {
  const parsed = teamNoticeDueSchema.safeParse(input);
  if (!parsed.success || !isCompanyId(parsed.data.companyId)) return err({ code: "INVALID_EVENT", message: "Invalid team notice due payload" });
  return ok({ companyId: parsed.data.companyId, noticeId: parsed.data.noticeId as TeamNoticeId });
}

const orderDocumentDueSchema = z.strictObject({ companyId: z.uuid(), orderId: z.uuid() });
export function parseOrderDocumentDue(input: unknown): Result<OrderDocumentDue, EventBusError> {
  const parsed = orderDocumentDueSchema.safeParse(input);
  if (!parsed.success || !isCompanyId(parsed.data.companyId) || !isOrderId(parsed.data.orderId)) return err({ code: "INVALID_EVENT", message: "Invalid order document due payload" });
  return ok({ companyId: parsed.data.companyId, orderId: parsed.data.orderId });
}
