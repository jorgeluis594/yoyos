import { randomUUID } from "node:crypto";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { handoverRefusals, noticeDocumentKinds, notIssuedReasons, takingData } from "@core/src/features/orders/reply-facts-composition";
import type { SaleDocumentId, TeamNotice, TeamNoticeContent, TeamNoticeId } from "@core/src/features/orders/domain/team-notice";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ProductId } from "@core/src/features/products/domain/product";

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string; retryable?: boolean }>;

const productId = z.uuid().transform((value) => value as ProductId);
const saleDocument = z.strictObject({ saleDocumentId: z.uuid().transform((value) => value as SaleDocumentId) });
const noData = z.strictObject({});
const content = <Kind extends string, Data extends z.ZodType>(kind: Kind, data: Data) => z.strictObject({ kind: z.literal(kind), data });

/** Validates the `kind` and `data` of a `TeamNotice` on write and on read. */
export const teamNoticeSchema: z.ZodType<TeamNoticeContent> = z.discriminatedUnion("kind", [
  content("handover_unclear", noData),
  content("seller_wrote_first", noData),
  content("started_without_product", noData),
  content("handover_refused", z.strictObject({ reason: z.enum(handoverRefusals), productId: productId.nullable() })),
  content("data_missing", z.strictObject({ missing: z.array(z.enum(takingData)), products: z.array(z.strictObject({ productId, options: z.array(z.string().min(1)) })) })),
  content("district_not_covered", noData),
  content("total_changed", noData),
  content("delivery_raised_total", noData),
  content("message_not_sent", noData),
  content("closing_not_sent", noData),
  content("out_of_stock", z.strictObject({ productIds: z.array(productId) })),
  content("paid_waiting_stock", z.strictObject({ productIds: z.array(productId) })),
  content("free_messages_ending", noData),
  content("free_messages_used", noData),
  content("sending_stopped", noData),
  content("document_not_issued", z.strictObject({ kind: z.enum(noticeDocumentKinds), reason: z.enum(notIssuedReasons) })),
  content("document_rejected", saleDocument),
  content("document_to_send", saleDocument),
]);

/**
 * Writes a notice, in the transaction of the decision when there is one. Null when its `dedupeKey` was already recorded; otherwise the id to
 * publish after the commit. Needs the company context.
 */
export async function recordTeamNotice(notice: TeamNotice): Promise<Result<TeamNoticeId | null, Failure>> {
  const companyId = getCompanyId();
  const parsed = teamNoticeSchema.safeParse({ kind: notice.kind, data: notice.data });
  if (!parsed.success) return err({ code: "INVALID_STORED_DATA", message: "Invalid team notice" });
  const id = randomUUID() as TeamNoticeId;
  try {
    const created = await prisma.teamNotice.createMany({ data: [{ companyId, id, kind: parsed.data.kind, data: parsed.data.data, orderId: notice.orderId,
      messageId: notice.messageId, dedupeKey: notice.dedupeKey }], skipDuplicates: true });
    return ok(created.count === 1 ? id : null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_record_team_notice", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_record_team_notice");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to record the team notice" });
  }
}

/** A recorded notice as it is sent and opened. */
export type StoredTeamNotice = Readonly<{ id: TeamNoticeId; content: TeamNoticeContent; orderId: OrderId | null; messageId: ChatMessageId | null }>;

async function guarded<T>(event: string, work: (companyId: string) => Promise<Result<T, Failure>>): Promise<Result<T, Failure>> {
  const companyId = getCompanyId();
  try {
    return await work(companyId);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Team notices unavailable" });
  }
}

const noticeColumns = { id: true, kind: true, data: true, orderId: true, messageId: true } as const;

function storedNotice(companyId: string, row: Readonly<{ id: string; kind: string; data: unknown; orderId: string | null; messageId: string | null }>): Result<StoredTeamNotice, Failure> {
  const content = teamNoticeSchema.safeParse({ kind: row.kind, data: row.data });
  if (!content.success) {
    log.error({ event: "invalid_stored_team_notice", companyId, noticeId: row.id, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_team_notice");
    return err({ code: "INVALID_STORED_DATA", message: "Invalid stored team notice" });
  }
  return ok({ id: row.id as TeamNoticeId, content: content.data, orderId: row.orderId as OrderId | null,
    messageId: row.messageId as ChatMessageId | null });
}

/** Null when the company has no such notice. Needs the company context, as the ones below. */
export const findTeamNotice = (noticeId: TeamNoticeId) => guarded<StoredTeamNotice | null>("unable_to_find_team_notice", async (companyId) => {
  const row = await prisma.teamNotice.findFirst({ where: { id: noticeId, companyId }, select: noticeColumns });
  return row ? storedNotice(companyId, row) : ok(null);
});

/** Marks the notice as sent in one statement, so only one of two jobs gets it. Null when it was already taken or does not exist. */
export const claimTeamNotice = (noticeId: TeamNoticeId, now: Date) => guarded<StoredTeamNotice | null>("unable_to_claim_team_notice", async (companyId) => {
  const [row] = await prisma.teamNotice.updateManyAndReturn({ where: { id: noticeId, companyId, sentAt: null }, data: { sentAt: now }, select: noticeColumns });
  if (!row) return ok(null);
  const stored = storedNotice(companyId, row);
  // The claim stays: a retry would only read it as already sent and hide the cause.
  return stored.success ? stored : err({ ...stored.error, retryable: false });
});

export const releaseTeamNotice = (noticeId: TeamNoticeId) => guarded<null>("unable_to_release_team_notice", async (companyId) => {
  await prisma.teamNotice.updateMany({ where: { id: noticeId, companyId }, data: { sentAt: null } });
  return ok(null);
});

/** The notices written before `createdBefore` that nobody has sent, oldest first. */
export const findUnsentTeamNotices = (createdBefore: Date, limit: number) => guarded<readonly TeamNoticeId[]>("unable_to_find_unsent_team_notices", async (companyId) => {
  const rows = await prisma.teamNotice.findMany({ where: { companyId, sentAt: null, createdAt: { lte: createdBefore } }, orderBy: { createdAt: "asc" }, take: limit,
    select: { id: true } });
  return ok(rows.map((row) => row.id as TeamNoticeId));
});
