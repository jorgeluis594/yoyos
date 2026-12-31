import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { z } from "zod";
import type {
  DeliverySignal, IdentityLookup, InboxBatch, LinkMessageRecord, MessageKind, MessageStore, OutgoingMessage, PendingIdentityKey, Placement, ResolvableIdentity, ResolvedIdentity,
  SaveBatchOutcome, StoreError, TakenLink,
} from "@mobile/features/whatsapp/application/ports";
import {
  parseAccountId, parseChatId, parseCompanyId, parseCoreMessageId, parseImageReference, parseLinkId, parseMessageDraft, parseNativeMessageId, parsePhoneId, parseProtocolMessageId,
  type NativeMessageId, type UserId, type WhatsAppAccountId,
} from "@mobile/features/whatsapp/domain/ids";
import { phoneOfPhoneId } from "@mobile/features/whatsapp/domain/identity";
import { finishAttempt, type SendState } from "@mobile/features/whatsapp/domain/outgoing-message";
import type { InboundContent, InboundMessage } from "@mobile/features/whatsapp/domain/inbound-message";
import { undatedSortAt, type ConversationSummary, type StoredMessage, type SyncState } from "@mobile/features/whatsapp/domain/stored-message";
import type { RejectCode } from "@mobile/features/whatsapp/domain/sync-policy";
import type { LocalSql, SqlTransaction } from "@mobile/features/whatsapp/infrastructure/local-sql";

type SendColumn = "sending" | "sent" | "not_connected" | "refused" | "in_doubt";

type MessageRow = Readonly<{
  sent_by_user_id: string | null;
  id: string; link_id: string | null; company_id: string | null; account_id: string; chat_id: string; whatsapp_message_id: string;
  direction: "incoming" | "outgoing"; sent_at: number | null; arrival_seq: number; stored_at: number;
  content_type: "text" | "image"; text: string | null; image_mime_type: string | null; image_size: number | null; image_reference: string | null;
  sync_state: SyncState["state"]; sync_attempts: number; next_attempt_at: number | null; core_message_id: string | null;
  core_image_id: string | null; sync_error_code: string | null; synced_at: number | null; rejected_at: number | null;
  send_state: SendColumn | null; send_may_have_arrived: number; send_delivered: number;
  history: number;
  /** Only `nextPending` selects these two. */
  contact_phone_id?: string | null; contact_username?: string | null;
}>;

const storageFailure: StoreError = { code: "LOCAL_STORAGE_FAILED", message: "Local storage failed" };
const rejectCodes: readonly string[] = ["INVALID_INPUT", "PAYLOAD_TOO_LARGE", "UNSUPPORTED_MEDIA_TYPE", "IMAGE_UNAVAILABLE"];

// Stored data is corrupt if it fails these; the throw is translated to LOCAL_STORAGE_FAILED by `guarded`.
function unwrap<T>(result: Result<T, { message: string }>): T {
  if (!result.success) throw new Error(`Stored message is invalid: ${result.error.message}`);
  return result.data;
}

function toContent(row: MessageRow): InboundContent {
  if (row.content_type === "text") return { type: "text", text: row.text ?? "" };
  return {
    type: "image", caption: row.text, mimeType: row.image_mime_type, size: row.image_size,
    reference: unwrap(parseImageReference(row.image_reference ?? "")),
  };
}

function toSync(row: MessageRow): SyncState {
  switch (row.sync_state) {
    case "pending":
      return { state: "pending", attempts: row.sync_attempts, nextAttemptAt: new Date(row.next_attempt_at ?? row.stored_at) };
    case "synced":
      return { state: "synced", coreMessageId: unwrap(parseCoreMessageId(row.core_message_id ?? "")), syncedAt: new Date(row.synced_at ?? row.stored_at) };
    case "rejected": {
      if (!row.sync_error_code || !rejectCodes.includes(row.sync_error_code)) throw new Error("Stored rejection code is invalid");
      return { state: "rejected", code: row.sync_error_code as RejectCode, at: new Date(row.rejected_at ?? row.stored_at) };
    }
    default:
      return { state: row.sync_state };
  }
}

function toSend(state: SendColumn | null, mayHaveArrived: number): SendState {
  if (state === null || state === "sent") return { kind: "sent" };
  if (state === "sending") return { kind: "sending", mayHaveArrived: mayHaveArrived === 1 };
  return { kind: "failed", failure: state };
}

function toStored(row: MessageRow): StoredMessage {
  return {
    id: unwrap(parseNativeMessageId(row.id)),
    accountId: unwrap(parseAccountId(row.account_id)),
    chatId: unwrap(parseChatId(row.chat_id)),
    whatsappMessageId: unwrap(parseProtocolMessageId(row.whatsapp_message_id)),
    direction: row.direction,
    sentAt: row.sent_at === null ? null : new Date(row.sent_at),
    content: toContent(row),
    history: row.history === 1,
    linkId: row.link_id === null ? null : unwrap(parseLinkId(row.link_id)),
    companyId: row.company_id === null ? null : unwrap(parseCompanyId(row.company_id)),
    coreImageId: row.core_image_id,
    arrivalSeq: row.arrival_seq,
    storedAt: new Date(row.stored_at),
    sync: toSync(row),
    send: toSend(row.send_state, row.send_may_have_arrived),
    sentByUserId: row.sent_by_user_id === null ? null : row.sent_by_user_id as UserId,
    contact: { phone: row.contact_phone_id == null ? null : phoneOfPhoneId(row.contact_phone_id), username: row.contact_username ?? null },
  };
}

async function guarded<T>(operation: () => Promise<T>): Promise<Result<T, StoreError>> {
  try {
    return ok(await operation());
  } catch {
    return err(storageFailure);
  }
}

const selectMessage = "SELECT * FROM whatsapp_messages";

/** The send-time sort key; it must read exactly as in the `whatsapp_messages_chat_sort` index. */
const sortAt = (column: string) => `COALESCE(${column}, ${undatedSortAt})`;

const historyColumn = (kind: MessageKind) => kind === "history" ? 1 : 0;

/** Only what reached WhatsApp goes to core. */
const reachedWhatsApp = (table = "") => `(${table}send_state IS NULL OR ${table}send_state = 'sent')`;

/** Core already has the photo, or there is none: it needs nothing from WhatsApp. */
const photoReady = (table = "") => `(${table}content_type <> 'image' OR ${table}core_image_id IS NOT NULL)`;

// SQLite's default bound-parameter limit is 999; every chunk stays well below it.
const messageColumns = 18;
const messagesPerInsert = 50;
const idsPerLookup = 500;
const mappingsPerInsert = 200;
const profilesPerInsert = 300;
const pendingPerInsert = 150;
const lookupsPerQuery = 400;

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let at = 0; at < items.length; at += size) out.push(items.slice(at, at + size));
  return out;
}

const placeholders = (rows: number, columns: number) => Array.from({ length: rows }, () => `(${Array(columns).fill("?").join(", ")})`).join(", ");

/**
 * `placementsByAccount` gives the claim to the first account of the batch before duplicates are known. When that
 * account has no new message, the claim goes to the first account that has one and would otherwise be orphaned.
 */
function withClaimForFreshAccount(
  freshAccounts: readonly WhatsAppAccountId[], placements: ReadonlyMap<WhatsAppAccountId, Placement>,
): ReadonlyMap<WhatsAppAccountId, Placement> {
  const claimant = [...placements].find(([, placement]) => placement.kind === "linked" && placement.claim);
  if (!claimant || freshAccounts.includes(claimant[0])) return placements;
  const heir = freshAccounts.find((accountId) => (placements.get(accountId) ?? { kind: "orphan" }).kind === "orphan");
  return heir === undefined ? placements : new Map(placements).set(heir, claimant[1]);
}

/** Applies the claim of each account once; an account whose claim changes nothing is orphaned for the whole batch. */
async function effectivePlacements(
  tx: SqlTransaction, accounts: readonly WhatsAppAccountId[], placements: ReadonlyMap<WhatsAppAccountId, Placement>,
): Promise<Map<WhatsAppAccountId, Placement>> {
  const effective = new Map<WhatsAppAccountId, Placement>();
  for (const accountId of accounts) {
    const placement = placements.get(accountId) ?? { kind: "orphan" as const };
    if (placement.kind === "linked" && placement.claim) {
      // Idempotent: a concurrent claim by the same account succeeds; another account already owns the link.
      const claimed = await tx.run(
        "UPDATE whatsapp_links SET account_id = ? WHERE id = ? AND (account_id IS NULL OR account_id = ?)",
        accountId, placement.link.id, accountId,
      );
      effective.set(accountId, claimed === 1 ? placement : { kind: "orphan" });
    } else effective.set(accountId, placement);
  }
  return effective;
}

/** Two copies of one message in a batch are one message, and new wins over history. */
function mergeCopies(messages: readonly InboundMessage[]): Map<NativeMessageId, InboundMessage> {
  const byId = new Map<NativeMessageId, InboundMessage>();
  for (const message of messages) {
    const earlier = byId.get(message.id);
    if (earlier === undefined || (earlier.history && !message.history)) byId.set(message.id, message);
  }
  return byId;
}

/**
 * A history message arrived as new: it waits to be sent again, from the start. One without a link stays orphaned. It keeps
 * its uploaded image, its place and its arrival number, and takes the image reference of the new delivery.
 */
async function promote(tx: SqlTransaction, message: InboundMessage, now: Date): Promise<void> {
  await tx.run(
    `UPDATE whatsapp_messages SET history = 0, sync_attempts = 0, sync_error_code = NULL, rejected_at = NULL,
       sync_state = CASE sync_state WHEN 'orphaned' THEN 'orphaned' ELSE 'pending' END,
       next_attempt_at = CASE sync_state WHEN 'orphaned' THEN NULL ELSE ? END,
       image_reference = CASE content_type WHEN 'image' THEN COALESCE(?, image_reference) END
     WHERE id = ? AND history = 1`,
    now.getTime(), message.content.type === "image" ? message.content.reference : null, message.id,
  );
}

/** Inserts the messages whose id is not stored yet, with a fixed number of statements per batch, and promotes the history that arrives as new. */
async function insertNewMessages(
  tx: SqlTransaction, messages: readonly InboundMessage[], placements: ReadonlyMap<WhatsAppAccountId, Placement>, now: Date,
): Promise<SaveBatchOutcome> {
  if (messages.length === 0) return { stored: 0, duplicates: 0, pendingSync: 0, settled: 0, promoted: 0 };
  const incoming = mergeCopies(messages);
  const known = new Map<string, boolean>();
  for (const ids of chunks([...incoming.keys()], idsPerLookup)) {
    const rows = await tx.all<{ id: string; history: number }>(`SELECT id, history FROM whatsapp_messages WHERE id IN (${placeholders(ids.length, 1).replace(/[()]/g, "")})`, ...ids);
    for (const row of rows) known.set(row.id, row.history === 1);
  }
  const fresh: InboundMessage[] = [];
  let promoted = 0;
  for (const message of incoming.values()) {
    const storedAsHistory = known.get(message.id);
    if (storedAsHistory === undefined) fresh.push(message);
    else if (storedAsHistory && !message.history) {
      await promote(tx, message, now);
      promoted += 1;
    }
  }
  const duplicates = messages.length - fresh.length;
  if (fresh.length === 0) return { stored: 0, duplicates, pendingSync: 0, settled: 0, promoted };
  const freshAccounts = [...new Set(fresh.map((message) => message.accountId))];
  const effective = await effectivePlacements(tx, freshAccounts, withClaimForFreshAccount(freshAccounts, placements));
  const top = await tx.first<{ last: number }>("SELECT COALESCE(MAX(arrival_seq), 0) AS last FROM whatsapp_messages");
  if (!top) throw new Error("Arrival sequence unavailable");
  let seq = top.last;
  let pendingSync = 0;
  const values = fresh.map((message) => {
    const placement = effective.get(message.accountId);
    const linked = placement?.kind === "linked";
    if (linked) pendingSync += 1;
    const content = message.content;
    seq += 1;
    return [
      message.id, linked ? placement.link.id : null, linked ? placement.link.companyId : null, message.accountId, message.chatId,
      message.whatsappMessageId, message.direction, message.sentAt?.getTime() ?? null, seq, now.getTime(),
      content.type, content.type === "text" ? content.text : content.caption,
      content.type === "image" ? content.mimeType : null, content.type === "image" ? content.size : null,
      content.type === "image" ? content.reference : null, linked ? "pending" : "orphaned", linked ? now.getTime() : null, message.history ? 1 : 0,
    ];
  });
  for (const rows of chunks(values, messagesPerInsert)) {
    await tx.run(
      `INSERT INTO whatsapp_messages (id, link_id, company_id, account_id, chat_id, whatsapp_message_id, direction, sent_at, arrival_seq, stored_at,
         content_type, text, image_mime_type, image_size, image_reference, sync_state, next_attempt_at, history)
       VALUES ${placeholders(rows.length, messageColumns)}`,
      ...rows.flat(),
    );
  }
  return { stored: fresh.length, duplicates, pendingSync, settled: 0, promoted };
}

/** Queues a new taken action for the link of the message; `from` limits it to a link in that state. A message without link changes nothing. */
async function takeLink(tx: SqlTransaction, messageId: string, newId: () => string, from?: "none"): Promise<void> {
  await tx.run(
    `UPDATE whatsapp_link_messages SET taken_state = 'pending', taken_action_id = ?, attempts = 0, next_attempt_at = NULL
     WHERE message_id = ?${from === undefined ? "" : " AND taken_state = 'none'"}`,
    newId(), messageId,
  );
}

/**
 * A message in doubt is sent; one being sent remembers the signal and keeps its state. Returns how many became sent.
 * One statement per group of ids, served by the unique index of account, chat and protocol id.
 */
async function settleDelivered(tx: SqlTransaction, deliveries: readonly DeliverySignal[], newId: () => string): Promise<number> {
  let settled = 0;
  for (const delivery of deliveries) {
    for (const ids of chunks(delivery.whatsappMessageIds, idsPerLookup)) {
      const rows = await tx.all<{ id: string; send_state: SendColumn }>(
        `UPDATE whatsapp_messages SET
           send_state = CASE send_state WHEN 'in_doubt' THEN 'sent' ELSE send_state END,
           send_delivered = CASE send_state WHEN 'sending' THEN 1 ELSE send_delivered END
         WHERE account_id = ? AND chat_id = ? AND whatsapp_message_id IN (${ids.map(() => "?").join(", ")}) AND send_state IN ('sending', 'in_doubt')
         RETURNING id, send_state`,
        delivery.accountId, delivery.chatId, ...ids,
      );
      for (const row of rows) {
        if (row.send_state !== "sent") continue;
        settled += 1;
        // A link in doubt was already counted as taken; only one that never was is counted here.
        await takeLink(tx, row.id, newId, "none");
      }
    }
  }
  return settled;
}

/** Where a message sent now goes: after the chat's latest dated message even when the phone's clock is slow. */
async function chatEnd(tx: SqlTransaction, companyId: string, chatId: string, now: Date): Promise<{ sentAt: number; arrivalSeq: number }> {
  const latest = await tx.first<{ at: number }>(
    `SELECT sent_at AS at FROM whatsapp_messages WHERE company_id = ? AND chat_id = ? AND ${sortAt("sent_at")} < ${undatedSortAt}
     ORDER BY ${sortAt("sent_at")} DESC, arrival_seq DESC LIMIT 1`,
    companyId, chatId,
  );
  const top = await tx.first<{ last: number }>("SELECT COALESCE(MAX(arrival_seq), 0) AS last FROM whatsapp_messages");
  if (!top) throw new Error("Arrival sequence unavailable");
  return { sentAt: Math.max(now.getTime(), latest?.at ?? 0), arrivalSeq: top.last + 1 };
}

const pendingRow = z.object({
  account_id: z.string(), phone_id: z.string(), whatsapp_message_id: z.string(), draft: z.string(), chat_id: z.string(), history: z.number(),
});

function toResolvable(row: unknown): ResolvableIdentity {
  const parsed = pendingRow.parse(row);
  return {
    key: {
      accountId: unwrap(parseAccountId(parsed.account_id)), phoneId: unwrap(parsePhoneId(parsed.phone_id)),
      whatsappMessageId: unwrap(parseProtocolMessageId(parsed.whatsapp_message_id)),
    },
    draft: unwrap(parseMessageDraft(parsed.draft)), chatId: unwrap(parseChatId(parsed.chat_id)), history: parsed.history === 1,
  };
}

const resolvableSelect = `SELECT p.account_id, p.phone_id, p.whatsapp_message_id, p.draft, p.history, m.chat_id
  FROM whatsapp_pending_identities p
  JOIN whatsapp_identity_mappings m ON m.account_id = p.account_id AND m.phone_id = p.phone_id`;

async function deletePending(tx: SqlTransaction, keys: readonly PendingIdentityKey[]): Promise<void> {
  for (const rows of chunks(keys, 300)) {
    await tx.run(
      `DELETE FROM whatsapp_pending_identities WHERE (account_id, phone_id, whatsapp_message_id) IN (VALUES ${placeholders(rows.length, 3)})`,
      ...rows.flatMap((key) => [key.accountId, key.phoneId, key.whatsappMessageId]),
    );
  }
}

/** `newId` names each taken-link action, so core records it once. */
export function createSqliteMessageStore(sql: LocalSql, newId: () => string): MessageStore {
  return {
    saveInboxBatch: (batch: InboxBatch, placements, now) => guarded(() => sql.transaction(async (tx) => {
      for (const rows of chunks(batch.mappings, mappingsPerInsert)) {
        await tx.run(
          `INSERT INTO whatsapp_identity_mappings (account_id, phone_id, chat_id, mapped_at) VALUES ${placeholders(rows.length, 4)}
           ON CONFLICT (account_id, phone_id) DO UPDATE SET chat_id = excluded.chat_id, mapped_at = excluded.mapped_at`,
          ...rows.flatMap((mapping) => [mapping.accountId, mapping.phoneId, mapping.chatId, now.getTime()]),
        );
      }
      for (const rows of chunks(batch.profiles, profilesPerInsert)) {
        await tx.run(
          `INSERT INTO whatsapp_contact_profiles (account_id, chat_id, username) VALUES ${placeholders(rows.length, 3)}
           ON CONFLICT (account_id, chat_id) DO UPDATE SET username = excluded.username`,
          ...rows.flatMap((profile) => [profile.accountId, profile.chatId, profile.username]),
        );
      }
      const outcome = await insertNewMessages(tx, batch.messages, placements, now);
      const settled = await settleDelivered(tx, batch.deliveries, newId);
      for (const rows of chunks(batch.unresolved, pendingPerInsert)) {
        await tx.run(
          // The same precedence as for stored messages: a new delivery replaces a history one, never the other way.
          `INSERT INTO whatsapp_pending_identities (account_id, phone_id, whatsapp_message_id, draft, received_at, history) VALUES ${placeholders(rows.length, 6)}
           ON CONFLICT (account_id, phone_id, whatsapp_message_id) DO UPDATE SET draft = excluded.draft, history = 0
           WHERE whatsapp_pending_identities.history = 1 AND excluded.history = 0`,
          ...rows.flatMap((message) => [message.accountId, message.phoneId, message.whatsappMessageId, message.draft, now.getTime(), message.history ? 1 : 0]),
        );
      }
      return { ...outcome, settled };
    })),

    nextResolvable: (lookups: readonly IdentityLookup[] | null, limit) => guarded(async () => {
      if (lookups === null) return (await sql.all(`${resolvableSelect} ORDER BY p.received_at, p.rowid LIMIT ?`, limit)).map(toResolvable);
      const found: ResolvableIdentity[] = [];
      for (const rows of chunks(lookups, lookupsPerQuery)) {
        if (found.length >= limit) break;
        const page = await sql.all(
          `${resolvableSelect} WHERE (p.account_id, p.phone_id) IN (VALUES ${placeholders(rows.length, 2)}) ORDER BY p.received_at, p.rowid LIMIT ?`,
          ...rows.flatMap((lookup) => [lookup.accountId, lookup.phoneId]), limit - found.length,
        );
        found.push(...page.map(toResolvable));
      }
      return found;
    }),

    saveResolved: (resolved: readonly ResolvedIdentity[], dropped, placements, now) => guarded(() => sql.transaction(async (tx) => {
      const outcome = await insertNewMessages(tx, resolved.map((item) => item.message), placements, now);
      await deletePending(tx, [...resolved.map((item) => item.key), ...dropped]);
      return outcome;
    })),

    countPendingIdentities: (accountId) => guarded(async () => {
      const row = await sql.first<{ total: number }>("SELECT COUNT(*) AS total FROM whatsapp_pending_identities WHERE account_id = ? AND history = 0", accountId);
      return row?.total ?? 0;
    }),

    // One statement: the profile by its primary key and the chat's latest mapping through `whatsapp_identity_mappings_chat`.
    nextPending: (companyId, now, limit, kind, photosToo) => guarded(async () => (await sql.all<MessageRow>(
      `SELECT m.*, p.username AS contact_username,
         (SELECT x.phone_id FROM whatsapp_identity_mappings x WHERE x.account_id = m.account_id AND x.chat_id = m.chat_id
          ORDER BY x.mapped_at DESC, x.phone_id DESC LIMIT 1) AS contact_phone_id
       FROM whatsapp_messages m
       LEFT JOIN whatsapp_contact_profiles p ON p.account_id = m.account_id AND p.chat_id = m.chat_id
       WHERE m.company_id = ? AND m.history = ? AND m.sync_state = 'pending' AND ${reachedWhatsApp("m.")}${photosToo ? "" : ` AND ${photoReady("m.")}`} AND COALESCE(m.next_attempt_at, 0) <= ?
       ORDER BY m.arrival_seq LIMIT ?`,
      companyId, historyColumn(kind), now.getTime(), limit,
    )).map(toStored)),

    nextRetryAt: (companyId, kind, photosToo) => guarded(async () => {
      const row = await sql.first<{ at: number | null }>(
        `SELECT MIN(COALESCE(next_attempt_at, 0)) AS at FROM whatsapp_messages
         WHERE company_id = ? AND history = ? AND sync_state = 'pending' AND ${reachedWhatsApp()}${photosToo ? "" : ` AND ${photoReady()}`}`,
        companyId, historyColumn(kind),
      );
      return row?.at == null ? null : new Date(row.at);
    }),

    // The three results name the copy that was sent: one that became new meanwhile stays pending and goes up again.
    markSynced: (sent, coreMessageId, at) => guarded(async () => {
      await sql.run(
        "UPDATE whatsapp_messages SET sync_state = 'synced', core_message_id = ?, synced_at = ?, next_attempt_at = NULL WHERE id = ? AND history = ? AND sync_state = 'pending'",
        coreMessageId, at.getTime(), sent.id, sent.history ? 1 : 0,
      );
    }),

    markRetry: (sent, attempts, nextAttemptAt) => guarded(async () => {
      await sql.run(
        "UPDATE whatsapp_messages SET sync_attempts = ?, next_attempt_at = ? WHERE id = ? AND history = ? AND sync_state = 'pending'",
        attempts, nextAttemptAt.getTime(), sent.id, sent.history ? 1 : 0,
      );
    }),

    saveCoreImageId: (id, imageId) => guarded(async () => {
      await sql.run("UPDATE whatsapp_messages SET core_image_id = ? WHERE id = ? AND content_type = 'image'", imageId, id);
    }),

    clearCoreImageId: (id) => guarded(async () => {
      await sql.run("UPDATE whatsapp_messages SET core_image_id = NULL WHERE id = ?", id);
    }),

    markRejected: (sent, code, at) => guarded(async () => {
      await sql.run(
        "UPDATE whatsapp_messages SET sync_state = 'rejected', sync_error_code = ?, rejected_at = ?, next_attempt_at = NULL WHERE id = ? AND history = ? AND sync_state = 'pending'",
        code, at.getTime(), sent.id, sent.history ? 1 : 0,
      );
    }),

    // One statement. Per chat: the latest dated message (a seek on `whatsapp_messages_chat_sort`), or the newest by arrival when
    // none is dated. The account, number and username come from the chat's latest message by arrival.
    listConversations: (companyId) => guarded(async () => {
      const rows = await sql.all<{
        chat_id: string; account_id: string; content_type: "text" | "image"; text: string | null; sent_at: number | null;
        direction: "incoming" | "outgoing"; send_state: SendColumn | null; send_may_have_arrived: number; message_count: number; unsynced: number; contact_username: string | null; contact_phone_id: string | null;
        customer_name: string | null; last_incoming_core_id: string | null;
      }>(
        `SELECT m.chat_id, l.account_id, m.content_type, m.text, m.sent_at, m.direction, m.send_state, m.send_may_have_arrived, s.message_count, s.unsynced,
           p.username AS contact_username, n.name AS customer_name,
           (SELECT x.phone_id FROM whatsapp_identity_mappings x WHERE x.account_id = l.account_id AND x.chat_id = l.chat_id
            ORDER BY x.mapped_at DESC, x.phone_id DESC LIMIT 1) AS contact_phone_id,
           (SELECT i.core_message_id FROM whatsapp_messages i
            WHERE i.company_id = ? AND i.chat_id = s.chat_id AND i.direction = 'incoming' AND i.core_message_id IS NOT NULL
            ORDER BY ${sortAt("i.sent_at")} DESC, i.arrival_seq DESC LIMIT 1) AS last_incoming_core_id
         FROM (SELECT g.chat_id, MAX(g.arrival_seq) AS last_seq, COUNT(*) AS message_count, SUM(g.sync_state = 'pending' AND g.history = 0 AND ${reachedWhatsApp("g.")}) AS unsynced,
                      COALESCE((SELECT d.arrival_seq FROM whatsapp_messages d
                                WHERE d.company_id = ? AND d.chat_id = g.chat_id AND ${sortAt("d.sent_at")} < ${undatedSortAt}
                                ORDER BY ${sortAt("d.sent_at")} DESC, d.arrival_seq DESC LIMIT 1), MAX(g.arrival_seq)) AS shown_seq
               FROM whatsapp_messages g WHERE g.company_id = ? GROUP BY g.chat_id) s
         JOIN whatsapp_messages m ON m.arrival_seq = s.shown_seq
         JOIN whatsapp_messages l ON l.arrival_seq = s.last_seq
         LEFT JOIN whatsapp_contact_profiles p ON p.account_id = l.account_id AND p.chat_id = l.chat_id
         LEFT JOIN whatsapp_contact_names n ON n.company_id = ? AND n.account_id = l.account_id AND n.chat_id = l.chat_id
         ORDER BY m.sent_at IS NULL, m.sent_at DESC, m.arrival_seq DESC`,
        companyId, companyId, companyId, companyId,
      );
      return rows.map((row): ConversationSummary => ({
        chatId: unwrap(parseChatId(row.chat_id)),
        accountId: unwrap(parseAccountId(row.account_id)),
        contact: { phone: row.contact_phone_id === null ? null : phoneOfPhoneId(row.contact_phone_id), username: row.contact_username },
        customerName: row.customer_name,
        lastMessage: {
          preview: row.text, type: row.content_type, sentAt: row.sent_at === null ? null : new Date(row.sent_at), direction: row.direction,
          send: toSend(row.send_state, row.send_may_have_arrived),
        },
        lastIncomingCoreId: row.last_incoming_core_id,
        messageCount: row.message_count,
        unsynced: row.unsynced,
      }));
    }),

    listMessages: (companyId, chatId, page) => guarded(async () => (await sql.all<MessageRow>(
      page.before === null
        ? `${selectMessage} WHERE company_id = ? AND chat_id = ? ORDER BY ${sortAt("sent_at")} DESC, arrival_seq DESC LIMIT ?`
        : `${selectMessage} WHERE company_id = ? AND chat_id = ?
             AND (${sortAt("sent_at")} < ? OR (${sortAt("sent_at")} = ? AND arrival_seq < ?)) ORDER BY ${sortAt("sent_at")} DESC, arrival_seq DESC LIMIT ?`,
      companyId, chatId, ...(page.before === null ? [] : [page.before.sortAt, page.before.sortAt, page.before.arrivalSeq]), page.limit,
    )).map(toStored)),

    findConversationContact: (companyId, chatId) => guarded(async () => {
      const row = await sql.first<{ account_id: string; contact_username: string | null; contact_phone_id: string | null; customer_name: string | null }>(
        `SELECT l.account_id, p.username AS contact_username, n.name AS customer_name,
           (SELECT x.phone_id FROM whatsapp_identity_mappings x WHERE x.account_id = l.account_id AND x.chat_id = l.chat_id
            ORDER BY x.mapped_at DESC, x.phone_id DESC LIMIT 1) AS contact_phone_id
         FROM whatsapp_messages l
         LEFT JOIN whatsapp_contact_profiles p ON p.account_id = l.account_id AND p.chat_id = l.chat_id
         LEFT JOIN whatsapp_contact_names n ON n.company_id = l.company_id AND n.account_id = l.account_id AND n.chat_id = l.chat_id
         WHERE l.company_id = ? AND l.chat_id = ? ORDER BY l.arrival_seq DESC LIMIT 1`,
        companyId, chatId,
      );
      if (!row) return null;
      return {
        accountId: unwrap(parseAccountId(row.account_id)),
        contact: { phone: row.contact_phone_id === null ? null : phoneOfPhoneId(row.contact_phone_id), username: row.contact_username },
        customerName: row.customer_name,
      };
    }),

    // One transaction for the whole answer: a name upserts, a null deletes. True when some name really changed.
    saveContactNames: (companyId, names, at) => guarded(() => sql.transaction(async (tx) => {
      let changed = 0;
      for (const entry of names) {
        if (entry.customerName === null) {
          changed += await tx.run("DELETE FROM whatsapp_contact_names WHERE company_id = ? AND account_id = ? AND chat_id = ?", companyId, entry.accountId, entry.chatId);
        } else {
          changed += await tx.run(
            `INSERT INTO whatsapp_contact_names (company_id, account_id, chat_id, name, updated_at) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT (company_id, account_id, chat_id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at
             WHERE name <> excluded.name`,
            companyId, entry.accountId, entry.chatId, entry.customerName, at.getTime(),
          );
        }
      }
      return changed > 0;
    })),

    findByCoreMessageId: (companyId, coreMessageId) => guarded(async () => {
      const row = await sql.first<MessageRow>(`${selectMessage} WHERE company_id = ? AND core_message_id = ?`, companyId, coreMessageId);
      return row ? toStored(row) : null;
    }),

    listFrom: (companyId, chatId, from, limit) => guarded(async () => (await sql.all<MessageRow>(
      `${selectMessage} WHERE company_id = ? AND chat_id = ?
         AND (${sortAt("sent_at")} > ? OR (${sortAt("sent_at")} = ? AND arrival_seq >= ?)) ORDER BY ${sortAt("sent_at")} DESC, arrival_seq DESC LIMIT ?`,
      companyId, chatId, from.sortAt, from.sortAt, from.arrivalSeq, limit,
    )).map(toStored)),

    findImage: (companyId, id) => guarded(async () => {
      const row = await sql.first<MessageRow>(`${selectMessage} WHERE id = ? AND company_id = ? AND content_type = 'image'`, id, companyId);
      if (!row) return null;
      const message = toStored(row);
      return message.content.type === "image" ? { messageId: message.id, reference: message.content.reference } : null;
    }),

    findChat: (companyId, chatId) => guarded(async () => {
      const row = await sql.first<{ account_id: string; link_id: string }>(
        "SELECT account_id, link_id FROM whatsapp_messages WHERE company_id = ? AND chat_id = ? ORDER BY arrival_seq DESC LIMIT 1",
        companyId, chatId,
      );
      return row ? { accountId: unwrap(parseAccountId(row.account_id)), linkId: unwrap(parseLinkId(row.link_id)) } : null;
    }),

    findMessage: (companyId, id) => guarded(async () => {
      const row = await sql.first<MessageRow>(`${selectMessage} WHERE id = ? AND company_id = ?`, id, companyId);
      return row ? toStored(row) : null;
    }),

    insertOutgoing: (message: OutgoingMessage, now, link?: LinkMessageRecord) => guarded(() => sql.transaction(async (tx) => {
      if (link) {
        const sending = await tx.first<{ id: string }>(
          `SELECT m.id FROM whatsapp_link_messages l JOIN whatsapp_messages m ON m.id = l.message_id
           WHERE l.company_id = ? AND l.order_id = ? AND m.send_state = 'sending' LIMIT 1`,
          message.companyId, link.orderId,
        );
        if (sending) return false;
      }
      const end = await chatEnd(tx, message.companyId, message.chatId, now);
      await tx.run(
        `INSERT INTO whatsapp_messages (id, link_id, company_id, account_id, chat_id, whatsapp_message_id, direction, sent_at, arrival_seq, stored_at,
           content_type, text, sync_state, next_attempt_at, send_state, sent_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, 'outgoing', ?, ?, ?, 'text', ?, 'pending', ?, 'sending', ?)`,
        message.id, message.linkId, message.companyId, message.accountId, message.chatId, message.whatsappMessageId,
        end.sentAt, end.arrivalSeq, now.getTime(), message.text, now.getTime(), message.userId,
      );
      if (link) {
        await tx.run(
          "INSERT INTO whatsapp_link_messages (message_id, company_id, order_id, url, order_number, taken_state) VALUES (?, ?, ?, ?, ?, 'none')",
          message.id, message.companyId, link.orderId, link.url, link.orderNumber,
        );
      }
      return true;
    })),

    startRetry: (companyId, id, now, replacement) => guarded(() => sql.transaction(async (tx) => {
      const row = await tx.first<{ chat_id: string; account_id: string; send_state: SendColumn | null }>(
        "SELECT chat_id, account_id, send_state FROM whatsapp_messages WHERE id = ? AND company_id = ?", id, companyId,
      );
      if (!row || (row.send_state !== "not_connected" && row.send_state !== "refused" && row.send_state !== "in_doubt")) return "not_failed";
      // The buyer may have written to a new number since the caller read the chat.
      const latest = await tx.first<{ account_id: string }>(
        "SELECT account_id FROM whatsapp_messages WHERE company_id = ? AND chat_id = ? ORDER BY arrival_seq DESC LIMIT 1", companyId, row.chat_id,
      );
      if (latest?.account_id !== row.account_id) return "other_number";
      const end = await chatEnd(tx, companyId, row.chat_id, now);
      await tx.run(
        `UPDATE whatsapp_messages SET send_state = 'sending', send_may_have_arrived = (send_state = 'in_doubt'), send_delivered = 0, sent_at = ?, arrival_seq = ?
         WHERE id = ? AND company_id = ?`,
        end.sentAt, end.arrivalSeq, id, companyId,
      );
      if (replacement && row.send_state !== "in_doubt") {
        await tx.run("UPDATE whatsapp_messages SET text = ? WHERE id = ?", replacement.text, id);
        await tx.run("UPDATE whatsapp_link_messages SET url = ? WHERE message_id = ?", replacement.url, id);
      }
      return "started";
    })),

    finishAttempt: (id: NativeMessageId, outcome) => guarded(() => sql.transaction(async (tx) => {
      const row = await tx.first<{
        company_id: string; chat_id: string; arrival_seq: number; send_may_have_arrived: number; send_delivered: number; taken_state: string | null;
      }>(
        `SELECT m.company_id, m.chat_id, m.arrival_seq, m.send_may_have_arrived, m.send_delivered, l.taken_state
         FROM whatsapp_messages m LEFT JOIN whatsapp_link_messages l ON l.message_id = m.id WHERE m.id = ? AND m.send_state = 'sending'`, id,
      );
      if (!row) return null;
      const state = finishAttempt({ mayHaveArrived: row.send_may_have_arrived === 1, delivered: row.send_delivered === 1 }, outcome);
      // WhatsApp's time, when it gave one; otherwise the message keeps its attempt's time.
      const acceptedAt = outcome.kind === "accepted" ? outcome.timestamp : null;
      await tx.run(
        "UPDATE whatsapp_messages SET send_state = ?, sent_at = COALESCE(?, sent_at) WHERE id = ?",
        state.kind === "sent" ? "sent" : state.failure, acceptedAt, id,
      );
      // An attempt that may have reached the buyer takes the link again. One that did not leave counts only when the
      // delivery signal shows the message arrived and no earlier attempt had counted.
      if (row.taken_state !== null) {
        if (outcome.kind === "accepted" || outcome.kind === "unconfirmed") await takeLink(tx, id, newId);
        else if (state.kind === "sent") await takeLink(tx, id, newId, "none");
      }
      // The ones waiting behind it have not been attempted: they cannot be older, or they would jump above it.
      if (acceptedAt !== null) {
        await tx.run(
          "UPDATE whatsapp_messages SET sent_at = ? WHERE company_id = ? AND chat_id = ? AND send_state = 'sending' AND sent_at < ? AND arrival_seq > ?",
          acceptedAt, row.company_id, row.chat_id, acceptedAt, row.arrival_seq,
        );
      }
      return state;
    })),

    recoverInterrupted: (inFlight) => guarded(() => sql.transaction(async (tx) => {
      const sending = inFlight();
      const rows = await tx.all<{ id: string }>(
        `UPDATE whatsapp_messages SET send_state = CASE send_delivered WHEN 1 THEN 'sent' ELSE 'in_doubt' END
         WHERE send_state = 'sending' AND id NOT IN (${sending.map(() => "?").join(", ")}) RETURNING id`,
        ...sending,
      );
      // The attempt may have left, so its link counts as taken.
      for (const row of rows) await takeLink(tx, row.id, newId);
      return rows.length;
    })),

    findLinkMessage: (companyId, id) => guarded(async () => {
      const row = await sql.first<{ order_id: string; order_number: number; url: string }>(
        "SELECT order_id, order_number, url FROM whatsapp_link_messages WHERE message_id = ? AND company_id = ?", id, companyId,
      );
      return row ? { orderId: row.order_id, orderNumber: row.order_number, url: row.url } : null;
    }),

    listUnsentLinks: (companyId, chatId, accountId, orderId) => guarded(async () => (await sql.all<MessageRow & Readonly<{ link_url: string }>>(
      `SELECT m.*, l.url AS link_url FROM whatsapp_link_messages l JOIN whatsapp_messages m ON m.id = l.message_id
       WHERE l.company_id = ? AND l.order_id = ? AND m.company_id = ? AND m.chat_id = ? AND m.account_id = ? AND m.send_state <> 'sent'
       ORDER BY m.arrival_seq DESC`,
      companyId, orderId, companyId, chatId, accountId,
    )).map((row) => ({ message: toStored(row), url: row.link_url }))),

    nextTakenLinks: (companyId, now, limit) => guarded(async () => (await sql.all<{ message_id: string; order_id: string; taken_action_id: string; attempts: number }>(
      `SELECT message_id, order_id, taken_action_id, attempts FROM whatsapp_link_messages
       WHERE company_id = ? AND taken_state = 'pending' AND COALESCE(next_attempt_at, 0) <= ? ORDER BY next_attempt_at LIMIT ?`,
      companyId, now.getTime(), limit,
    )).map((row): TakenLink => ({
      messageId: unwrap(parseNativeMessageId(row.message_id)), orderId: row.order_id, actionId: row.taken_action_id, attempts: row.attempts,
    }))),

    nextTakenRetryAt: (companyId) => guarded(async () => {
      const row = await sql.first<{ at: number | null }>(
        "SELECT MIN(COALESCE(next_attempt_at, 0)) AS at FROM whatsapp_link_messages WHERE company_id = ? AND taken_state = 'pending'", companyId,
      );
      return row?.at == null ? null : new Date(row.at);
    }),

    closeTakenLink: (link, state) => guarded(async () => {
      await sql.run(
        "UPDATE whatsapp_link_messages SET taken_state = ?, next_attempt_at = NULL WHERE message_id = ? AND taken_action_id = ? AND taken_state = 'pending'",
        state, link.messageId, link.actionId,
      );
    }),

    retryTakenLink: (link, attempts, nextAttemptAt) => guarded(async () => {
      await sql.run(
        "UPDATE whatsapp_link_messages SET attempts = ?, next_attempt_at = ? WHERE message_id = ? AND taken_action_id = ? AND taken_state = 'pending'",
        attempts, nextAttemptAt.getTime(), link.messageId, link.actionId,
      );
    }),
  };
}
