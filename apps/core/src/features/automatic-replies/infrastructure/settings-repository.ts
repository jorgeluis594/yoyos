import { z } from "zod";
import { err, ok } from "@shared/functional";
import { parseKeyword, type Keyword } from "@shared/reply-keyword";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { prisma } from "@core/src/shared/infrastructure/persistance";
import { parsePauseMinutes, type PauseMinutes, type ReplyMode, type ReplySettings } from "@core/src/features/automatic-replies/domain/reply-settings";

const modeSchema = z.enum(["off", "takes_order", "attends"]);

type SettingsReadError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

/** Null when the business never saved them. Needs the company context. */
export async function findReplySettings(companyId: CompanyId): Promise<Result<ReplySettings | null, SettingsReadError>> {
  try {
    const row = await prisma.automaticReplySettings.findUnique({ where: { companyId }, select: { mode: true, switchedOnAt: true, keyword: true, pauseMinutes: true } });
    if (!row) return ok(null);
    const pause = parsePauseMinutes(row.pauseMinutes);
    const mode = modeSchema.safeParse(row.mode);
    const keyword = row.keyword === null ? ok(null) : parseKeyword(row.keyword);
    if (!pause.success || !mode.success || !keyword.success) return err({ code: "INVALID_STORED_DATA", message: "Invalid stored reply settings" });
    return ok({ mode: mode.data, switchedOnAt: row.switchedOnAt, keyword: keyword.data, pauseMinutes: pause.data });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_load_reply_settings", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_load_reply_settings");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to load reply settings" });
  }
}

/** A failed write, logged without what was written. Needs the company context. */
async function write(event: string, companyId: CompanyId, statement: () => Promise<unknown>): Promise<Result<null, SettingsReadError>> {
  try {
    await statement();
    return ok(null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save reply settings" });
  }
}

/** `switchedOnAt` is null exactly for `off`. The pause keeps what it had, and so does the keyword when none is given. */
export const saveReplyMode = (companyId: CompanyId, mode: ReplyMode, switchedOnAt: Date | null, keyword?: Keyword) =>
  write("unable_to_save_reply_mode", companyId, () => {
    const data = { mode, switchedOnAt, ...(keyword === undefined ? {} : { keyword }) };
    return prisma.automaticReplySettings.upsert({ where: { companyId }, create: { companyId, ...data }, update: data });
  });

export const saveReplyKeyword = (companyId: CompanyId, keyword: Keyword) => write("unable_to_save_reply_keyword", companyId,
  () => prisma.automaticReplySettings.upsert({ where: { companyId }, create: { companyId, keyword }, update: { keyword } }));

export const saveReplyPause = (companyId: CompanyId, pauseMinutes: PauseMinutes) => write("unable_to_save_reply_pause", companyId,
  () => prisma.automaticReplySettings.upsert({ where: { companyId }, create: { companyId, pauseMinutes }, update: { pauseMinutes } }));

/** Makes every unfinished turn of the company due at `at`: only a closed turn has no due time. */
export const wakeReplyTurns = (companyId: CompanyId, at: Date) => write("unable_to_wake_reply_turns", companyId,
  () => prisma.replyTurn.updateMany({ where: { companyId, dueAt: { not: null } }, data: { dueAt: at } }));
