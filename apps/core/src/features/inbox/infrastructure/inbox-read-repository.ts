import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { unshownKinds } from "@core/src/features/chats/unshown-kinds-composition";
import type { InboxChatsQuery } from "@core/src/features/inbox/application/list-inbox-chats";
import type { ConversationRow, InboxChatHead } from "@core/src/features/inbox/application/read-inbox-chat";
import type { InboxFailure } from "@core/src/features/inbox/application/resolve-answer-state";
import type { InboxChatRow, MessageCursor } from "@core/src/features/inbox/domain/conversation";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";

/**
 * The reads of the inbox screen. It reads tables of `chats`, `contacts`, `customers` and `automatic-replies`, read-only: one page is one
 * statement.
 */

const unavailable = (event: string, cause: unknown): Result<never, InboxFailure> => {
  if (!isPersistenceFailure(cause)) throw cause;
  // The error may quote a message, a name or a search, so only the event is logged.
  log.error({ event, companyId: getCompanyId(), errorCode: "PERSISTENCE_UNAVAILABLE" }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the inbox" });
};

const invalid = (event: string): Result<never, InboxFailure> => {
  log.error({ event, companyId: getCompanyId(), errorCode: "INVALID_STORED_DATA" }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Invalid stored inbox data" });
};

const yoyosReason = z.enum(["window_closed", "unknown_time", "out_of_stock", "refused", "disconnected", "other", "monthly_limit"]);

/**
 * The three sources of a conversation of the chat `chat`, each already ordered and cut, so each uses its index. `ChatMessage` times are
 * UTC without a zone and the others carry one: the cursor is converted to the type of each source, never the indexed column.
 * A reply of Yoyos that is only saved or was cancelled was never said.
 */
function conversationSources(chat: Prisma.Sql, before: MessageCursor | null, limit: number): Prisma.Sql {
  const companyId = getCompanyId();
  const earlier = (at: Prisma.Sql, id: Prisma.Sql, zone: Prisma.Sql) =>
    before ? Prisma.sql`AND (${at}, ${id}) < (${before.at}::timestamptz ${zone}, ${before.id}::uuid)` : Prisma.empty;
  const messageAt = Prisma.sql`LEAST(m."sentAt", m."receivedAt")`;
  const unshownAt = Prisma.sql`LEAST(u."sentAt", u."receivedAt")`;
  const replyAt = Prisma.sql`COALESCE(r."sentAt", r."settledAt")`;
  return Prisma.sql`
    (SELECT CASE m."direction" WHEN 'incoming' THEN 'buyer' ELSE 'store' END AS "from", m."id", ${messageAt} AT TIME ZONE 'UTC' AS "at",
        COALESCE(m."text", m."caption") AS "text", m."type" = 'image' AS "isPhoto", m."imageId", m."photoState", NULL::text AS "kind",
        NULL::text AS "state", NULL::text AS "reason", NULL::timestamptz AS "deliveredAt", NULL::timestamptz AS "readAt"
      FROM "ChatMessage" m
      WHERE m."companyId" = ${companyId}::uuid AND m."chatId" = ${chat} AND NOT m."copyOfReply" ${earlier(messageAt, Prisma.sql`m."id"`, Prisma.sql`AT TIME ZONE 'UTC'`)}
      ORDER BY ${messageAt} DESC, m."id" DESC LIMIT ${limit})
    UNION ALL
    (SELECT 'buyer_unshown', u."id", ${unshownAt}, NULL, false, NULL, NULL, u."kind"::text, NULL, NULL, NULL, NULL
      FROM "UnshownMessage" u
      WHERE u."companyId" = ${companyId}::uuid AND u."chatId" = ${chat} ${earlier(unshownAt, Prisma.sql`u."id"`, Prisma.empty)}
      ORDER BY ${unshownAt} DESC, u."id" DESC LIMIT ${limit})
    UNION ALL
    (SELECT 'yoyos', r."id", ${replyAt}, r."text", false, NULL, NULL, NULL, r."state"::text, r."reason"::text, r."deliveredAt", r."readAt"
      FROM "BuyerReply" r
      WHERE r."companyId" = ${companyId}::uuid AND r."chatId" = ${chat} AND r."state" IN ('sent', 'in_doubt', 'not_sent')
        ${earlier(replyAt, Prisma.sql`r."id"`, Prisma.empty)}
      ORDER BY ${replyAt} DESC, r."id" DESC LIMIT ${limit})`;
}

const sourceRow = z.object({
  from: z.enum(["buyer", "store", "buyer_unshown", "yoyos"]),
  id: z.uuid(),
  at: z.date(),
  text: z.string().nullable(),
  isPhoto: z.boolean(),
  imageId: z.uuid().nullable(),
  photoState: z.enum(["pending", "unavailable"]).nullable(),
  kind: z.enum(unshownKinds).nullable(),
  state: z.enum(["sent", "in_doubt", "not_sent"]).nullable(),
  reason: yoyosReason.nullable(),
  deliveredAt: z.date().nullable(),
  readAt: z.date().nullable(),
});

function conversationRow(row: z.output<typeof sourceRow>): ConversationRow | null {
  const { from, id, at, text, isPhoto, imageId, photoState, kind, state, reason, deliveredAt, readAt } = row;
  if (from === "buyer" || from === "store") return { from, id, at, text, photo: isPhoto ? { imageId, photoState } : null };
  if (from === "buyer_unshown") return kind && { from, id, at, kind };
  if (text === null) return null;
  if (state === "sent") return { from, id, at, text, status: { kind: "sent", deliveredAt, readAt } };
  if (state === "in_doubt") return { from, id, at, text, status: { kind: "in_doubt" } };
  return reason && { from, id, at, text, status: { kind: "not_sent", reason } };
}

export async function findConversation({ chatId, before, limit }: Readonly<{ chatId: string; before: MessageCursor | null; limit: number }>):
  Promise<Result<readonly ConversationRow[], InboxFailure>> {
  try {
    const rows = await prisma.$queryRaw<unknown[]>(Prisma.sql`${conversationSources(Prisma.sql`${chatId}::uuid`, before, limit)} ORDER BY "at" DESC, "id" DESC LIMIT ${limit}`);
    const parsed = z.array(sourceRow).safeParse(rows);
    if (!parsed.success) return invalid("invalid_stored_conversation");
    const items = parsed.data.map(conversationRow);
    return items.every((item) => item !== null) ? ok(items) : invalid("invalid_stored_conversation");
  } catch (cause) {
    return unavailable("unable_to_read_conversation", cause);
  }
}

const label = Prisma.sql`NULLIF(cu."name", '') AS "name", ct."phone", ct."username", RIGHT(SPLIT_PART(ct."whatsappLid", '@', 1), 4) AS "lidSuffix"`;
const labelJoins = Prisma.sql`
  JOIN "Contact" ct ON ct."companyId" = c."companyId" AND ct."id" = c."contactId"
  LEFT JOIN "Customer" cu ON cu."companyId" = ct."companyId" AND cu."id" = ct."customerId"`;

const labelShape = { id: z.uuid(), name: z.string().nullable(), phone: z.string().nullable(), username: z.string().nullable(), lidSuffix: z.string().nullable() };

export async function findInboxChat(chatId: string): Promise<Result<InboxChatHead | null, InboxFailure>> {
  try {
    const rows = await prisma.$queryRaw<unknown[]>(Prisma.sql`
      SELECT c."id", ${label} FROM "Chat" c ${labelJoins} WHERE c."companyId" = ${getCompanyId()}::uuid AND c."id" = ${chatId}::uuid`);
    const parsed = z.array(z.object(labelShape)).safeParse(rows);
    return parsed.success ? ok(parsed.data[0] ?? null) : invalid("invalid_stored_inbox_chat");
  } catch (cause) {
    return unavailable("unable_to_read_inbox_chat", cause);
  }
}

const listRow = z.object({
  ...labelShape,
  lastActivityAt: z.date(),
  unread: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  from: sourceRow.shape.from.nullable(),
  text: z.string().nullable(),
  isPhoto: z.boolean().nullable(),
  kind: sourceRow.shape.kind,
  state: sourceRow.shape.state,
});

function inboxChatRow({ hasMore: _hasMore, from, text, isPhoto, kind, state, ...chat }: z.output<typeof listRow>): InboxChatRow {
  void _hasMore;
  return { ...chat, last: from && { from, text, photo: isPhoto ?? false, kind, state: state === "sent" ? null : state } };
}

/**
 * The chats with activity, newest first, with their label and last message. The `limit + 1` chats are taken first and only then the lateral
 * reads of their last message run.
 */
export async function findInboxChats({ limit, search, unreadOnly, keep }: InboxChatsQuery):
  Promise<Result<Readonly<{ chats: readonly InboxChatRow[]; hasMore: boolean }>, InboxFailure>> {
  const companyId = getCompanyId();
  const matches = search === null ? Prisma.empty : search.kind === "phone"
    ? Prisma.sql`AND strpos(regexp_replace(ct."phone", '[^0-9]', '', 'g'), ${search.digits}) > 0`
    : Prisma.sql`AND (strpos(unaccent(lower(cu."name")), unaccent(lower(${search.term}))) > 0
        OR strpos(unaccent(lower(ct."username")), unaccent(lower(${search.term}))) > 0)`;
  // The joins are needed to choose the chats only when there is a search.
  const searched = search === null ? Prisma.empty : labelJoins;
  const chats = (only: Prisma.Sql) => Prisma.sql`
    SELECT c."id", c."companyId", c."contactId", c."lastActivityAt", c."unreadCount" FROM "Chat" c ${searched}
    WHERE c."companyId" = ${companyId}::uuid AND c."lastActivityAt" IS NOT NULL ${only} ${matches}
    ORDER BY c."lastActivityAt" DESC, c."id" LIMIT ${limit + 1}`;
  // The open chat is a branch of its own, so «unread» keeps using its partial index.
  const page = !unreadOnly ? chats(Prisma.empty) : keep === null ? chats(Prisma.sql`AND c."unreadCount" > 0`) : Prisma.sql`
    SELECT * FROM ((${chats(Prisma.sql`AND c."unreadCount" > 0`)}) UNION (${chats(Prisma.sql`AND c."id" = ${keep}::uuid`)})) AS both_chats
    ORDER BY "lastActivityAt" DESC, "id" LIMIT ${limit + 1}`;
  try {
    const rows = await prisma.$queryRaw<unknown[]>(Prisma.sql`
      WITH page AS MATERIALIZED (${page}),
      shown AS (SELECT * FROM page ORDER BY "lastActivityAt" DESC, "id" LIMIT ${limit})
      SELECT c."id", ${label}, c."lastActivityAt", c."unreadCount" AS "unread", (SELECT count(*) FROM page) > ${limit} AS "hasMore",
        last."from", last."text", last."isPhoto", last."kind", last."state"
      FROM shown c ${labelJoins}
      LEFT JOIN LATERAL (
        SELECT * FROM (${conversationSources(Prisma.sql`c."id"`, null, 1)}) AS sources ORDER BY "at" DESC, "id" DESC LIMIT 1
      ) last ON true
      ORDER BY c."lastActivityAt" DESC, c."id"`);
    const parsed = z.array(listRow).safeParse(rows);
    if (!parsed.success) return invalid("invalid_stored_inbox_list");
    return ok({ chats: parsed.data.map(inboxChatRow), hasMore: parsed.data[0]?.hasMore ?? false });
  } catch (cause) {
    return unavailable("unable_to_list_inbox_chats", cause);
  }
}

export async function countUnreadChats(): Promise<Result<number, InboxFailure>> {
  try {
    return ok(await prisma.chat.count({ where: { companyId: getCompanyId(), unreadCount: { gt: 0 } } }));
  } catch (cause) {
    return unavailable("unable_to_count_unread_chats", cause);
  }
}
