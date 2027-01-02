import { err, ok } from "@shared/functional";
import { z } from "zod";
import type { Result } from "@shared/result";
import type { ReleaseError, UnreleasedMessage } from "@core/src/features/chats/application/release-chat-messages";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";

const photoState = z.enum(["pending", "unavailable"]).nullable();

export async function findUnreleasedMessages({ chatId, since, messageId }: Readonly<{ chatId: string; since: Date; messageId?: string }>):
  Promise<Result<readonly UnreleasedMessage[], ReleaseError>> {
  try {
    const rows = await prisma.chatMessage.findMany({
      // An audio is never published, so nothing reads it and nothing waits for it.
      where: { companyId: getCompanyId(), chatId, type: { not: "audio" }, eventDispatchedAt: null, fromHistory: false,
        OR: [{ receivedAt: { gte: since } }, ...(messageId === undefined ? [] : [{ id: messageId }])] },
      orderBy: [{ receivedAt: "asc" }, { sentAt: "asc" }, { id: "asc" }],
      select: { id: true, receivedAt: true, sentAt: true, photoState: true },
    });
    const messages: UnreleasedMessage[] = [];
    for (const row of rows) {
      const state = photoState.safeParse(row.photoState);
      if (!state.success) return err({ code: "INVALID_STORED_DATA", message: "Invalid stored message" });
      messages.push({ ...row, photoState: state.data });
    }
    return ok(messages);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_unreleased_messages", companyId: getCompanyId(), chatId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_unreleased_messages");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read chat messages" });
  }
}
