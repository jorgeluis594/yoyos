import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { EventBusError } from "@core/src/shared/events/application/contracts";
import type { BuyerReplyDue } from "@core/src/features/automatic-replies/application/events";
import type { ChatId } from "@core/src/features/orders/domain/message-order";

const buyerReplyDueSchema = z.strictObject({ companyId: z.uuid(), chatId: z.uuid() });

export function parseBuyerReplyDue(input: unknown): Result<BuyerReplyDue, EventBusError> {
  const parsed = buyerReplyDueSchema.safeParse(input);
  return parsed.success ? ok({ companyId: parsed.data.companyId as CompanyId, chatId: parsed.data.chatId as ChatId })
    : err({ code: "INVALID_EVENT", message: "Invalid buyer reply due payload" });
}
