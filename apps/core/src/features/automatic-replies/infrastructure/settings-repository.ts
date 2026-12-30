import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma } from "@core/src/shared/infrastructure/persistance";
import { parsePauseMinutes, type ReplySettings } from "@core/src/features/automatic-replies/domain/reply-settings";

type SettingsReadError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

function isDatabaseFailure(cause: unknown) {
  return cause instanceof Prisma.PrismaClientKnownRequestError || cause instanceof Prisma.PrismaClientUnknownRequestError
    || cause instanceof Prisma.PrismaClientInitializationError;
}

/** Null when the business never saved them. Needs the company context. */
export async function findReplySettings(companyId: CompanyId): Promise<Result<ReplySettings | null, SettingsReadError>> {
  try {
    const row = await prisma.automaticReplySettings.findUnique({ where: { companyId }, select: { switchedOnAt: true, pauseMinutes: true } });
    if (!row) return ok(null);
    const pause = parsePauseMinutes(row.pauseMinutes);
    if (!pause.success) return err({ code: "INVALID_STORED_DATA", message: "Invalid stored reply settings" });
    return ok({ switchedOnAt: row.switchedOnAt, pauseMinutes: pause.data });
  } catch (cause) {
    if (!isDatabaseFailure(cause)) throw cause;
    log.error({ event: "unable_to_load_reply_settings", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_load_reply_settings");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to load reply settings" });
  }
}
