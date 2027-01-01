import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import * as SQLite from "expo-sqlite";
import type { SqlDatabase } from "@mobile/features/whatsapp/infrastructure/local-sql";

const databaseName = "yoyos-whatsapp.db";
const keyName = "yoyos_whatsapp_database_key_v1";

let opening: Promise<SQLite.SQLiteDatabase> | undefined;

export function openWhatsAppDatabase(): Promise<SQLite.SQLiteDatabase> {
  opening ??= open().catch((error: unknown) => {
    opening = undefined;
    throw error;
  });
  return opening;
}

async function open(): Promise<SQLite.SQLiteDatabase> {
  let key = await SecureStore.getItemAsync(keyName);
  if (key === null) {
    const bytes = await Crypto.getRandomBytesAsync(32);
    key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    await SecureStore.setItemAsync(keyName, key);
  }
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error("Invalid WhatsApp database key");

  const database = await SQLite.openDatabaseAsync(databaseName);
  try {
    await database.execAsync(`PRAGMA key = "x'${key}'"`);
    const cipher = await database.getFirstAsync<{ cipher_version: string }>("PRAGMA cipher_version");
    if (!cipher?.cipher_version) throw new Error("WhatsApp database requires SQLCipher");

    await migrateWhatsAppDatabase(database);
    return database;
  } catch (error) {
    await database.closeAsync();
    throw error;
  }
}

const schemaV2 = `
  CREATE TABLE whatsapp_links (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL,
    linked_by_user_id TEXT NOT NULL,
    account_id TEXT CHECK (account_id IS NULL OR account_id GLOB '[0-9]*@lid'),
    started_at INTEGER NOT NULL,
    ended_at INTEGER
  );
  CREATE UNIQUE INDEX whatsapp_links_one_active ON whatsapp_links ((1)) WHERE ended_at IS NULL;
  CREATE UNIQUE INDEX whatsapp_links_account ON whatsapp_links (account_id) WHERE account_id IS NOT NULL;
  CREATE TABLE whatsapp_messages (
    id TEXT PRIMARY KEY,
    link_id TEXT REFERENCES whatsapp_links(id),
    company_id TEXT,
    account_id TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    whatsapp_message_id TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('incoming','outgoing')),
    sent_at INTEGER,
    arrival_seq INTEGER NOT NULL UNIQUE,
    stored_at INTEGER NOT NULL,
    content_type TEXT NOT NULL CHECK (content_type IN ('text','image')),
    text TEXT,
    image_mime_type TEXT,
    image_size INTEGER,
    image_reference TEXT,
    sync_state TEXT NOT NULL CHECK (sync_state IN ('pending','synced','rejected','orphaned')),
    sync_attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER,
    core_message_id TEXT,
    sync_error_code TEXT,
    synced_at INTEGER,
    rejected_at INTEGER,
    CHECK ((content_type = 'text' AND text IS NOT NULL AND image_reference IS NULL)
        OR (content_type = 'image' AND image_reference IS NOT NULL)),
    CHECK ((link_id IS NULL) = (company_id IS NULL)),
    CHECK (sync_state <> 'orphaned' OR link_id IS NULL),
    CHECK (sync_state <> 'synced' OR core_message_id IS NOT NULL),
    CHECK (sync_state <> 'rejected' OR (sync_error_code IS NOT NULL AND rejected_at IS NOT NULL)),
    UNIQUE (account_id, chat_id, whatsapp_message_id)
  );
  CREATE INDEX whatsapp_messages_outbox ON whatsapp_messages (company_id, sync_state, next_attempt_at)
    WHERE sync_state = 'pending';
  CREATE INDEX whatsapp_messages_chat ON whatsapp_messages (company_id, chat_id, arrival_seq);
`;

const dropSchemaV1 = `
  DROP TABLE IF EXISTS whatsapp_outbox;
  DROP TABLE IF EXISTS whatsapp_auth_entries;
`;

const upgradeToV3 = "ALTER TABLE whatsapp_messages ADD COLUMN core_image_id TEXT; PRAGMA user_version = 3;";

const upgradeToV4 = `
  CREATE INDEX IF NOT EXISTS whatsapp_messages_core ON whatsapp_messages (company_id, core_message_id);
  PRAGMA user_version = 4;
`;

const upgradeToV5 = `
  CREATE TABLE whatsapp_pending_identities (
    account_id TEXT NOT NULL, phone_id TEXT NOT NULL, whatsapp_message_id TEXT NOT NULL,
    draft TEXT NOT NULL, received_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, phone_id, whatsapp_message_id)
  );
  CREATE TABLE whatsapp_identity_mappings (
    account_id TEXT NOT NULL, phone_id TEXT NOT NULL, chat_id TEXT NOT NULL,
    PRIMARY KEY (account_id, phone_id)
  );
  PRAGMA user_version = 5;
`;

const upgradeToV6 = `
  CREATE TABLE whatsapp_contact_profiles (
    account_id TEXT NOT NULL, chat_id TEXT NOT NULL, username TEXT NOT NULL,
    PRIMARY KEY (account_id, chat_id)
  );
  ALTER TABLE whatsapp_identity_mappings ADD COLUMN mapped_at INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX whatsapp_identity_mappings_chat ON whatsapp_identity_mappings (account_id, chat_id);
  PRAGMA user_version = 6;
`;

/** The expression is the same one the queries write, so SQLite can use the index. */
const upgradeToV7 = `
  CREATE INDEX IF NOT EXISTS whatsapp_messages_chat_sort ON whatsapp_messages (company_id, chat_id, COALESCE(sent_at, 253402300800000), arrival_seq);
  PRAGMA user_version = 7;
`;

const upgradeToV8 = `
  CREATE TABLE whatsapp_contact_names (
    company_id TEXT NOT NULL, account_id TEXT NOT NULL, chat_id TEXT NOT NULL,
    name TEXT NOT NULL CHECK (length(name) > 0), updated_at INTEGER NOT NULL,
    PRIMARY KEY (company_id, account_id, chat_id)
  );
  PRAGMA user_version = 8;
`;

/**
 * One way: a build that only knows version 8 refuses the database. The link table and its indexes come with this version
 * although nothing writes them yet.
 */
const upgradeToV9 = `
  ALTER TABLE whatsapp_messages ADD COLUMN send_state TEXT CHECK (send_state IN ('sending','sent','not_connected','refused','in_doubt'));
  ALTER TABLE whatsapp_messages ADD COLUMN send_may_have_arrived INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE whatsapp_messages ADD COLUMN send_delivered INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE whatsapp_messages ADD COLUMN sent_by_user_id TEXT;
  CREATE INDEX whatsapp_messages_sending ON whatsapp_messages (company_id) WHERE send_state = 'sending';
  CREATE TABLE whatsapp_link_messages (
    message_id TEXT PRIMARY KEY REFERENCES whatsapp_messages(id),
    company_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    url TEXT NOT NULL,
    order_number INTEGER NOT NULL,
    taken_state TEXT NOT NULL CHECK (taken_state IN ('none','pending','recorded','dropped')),
    taken_action_id TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER,
    CHECK (taken_state = 'none' OR taken_action_id IS NOT NULL)
  );
  CREATE INDEX whatsapp_link_messages_order ON whatsapp_link_messages (company_id, order_id);
  CREATE INDEX whatsapp_link_messages_taken ON whatsapp_link_messages (company_id, next_attempt_at) WHERE taken_state = 'pending';
  PRAGMA user_version = 9;
`;

/** `history` marks what WhatsApp delivered on linking. The outbox index finds the next new message without walking the waiting history. */
const upgradeToV10 = `
  ALTER TABLE whatsapp_messages ADD COLUMN history INTEGER NOT NULL DEFAULT 0 CHECK (history IN (0, 1));
  ALTER TABLE whatsapp_pending_identities ADD COLUMN history INTEGER NOT NULL DEFAULT 0 CHECK (history IN (0, 1));
  DROP INDEX whatsapp_messages_outbox;
  CREATE INDEX whatsapp_messages_outbox ON whatsapp_messages (company_id, history, arrival_seq) WHERE sync_state = 'pending';
  PRAGMA user_version = 10;
`;

/** The number of each link and of each account. A link that already existed counts as checked: it was made before the check. */
const upgradeToV11 = `
  ALTER TABLE whatsapp_links ADD COLUMN phone_number TEXT;
  ALTER TABLE whatsapp_links ADD COLUMN number_checked_at INTEGER;
  UPDATE whatsapp_links SET number_checked_at = started_at;
  CREATE TABLE whatsapp_account_numbers (account_id TEXT PRIMARY KEY, phone_number TEXT NOT NULL);
  PRAGMA user_version = 11;
`;

/** Runs one upgrade atomically: a failure rolls back and leaves `user_version` untouched. */
async function upgrade(database: Pick<SqlDatabase, "execAsync">, statements: string): Promise<void> {
  await database.execAsync("BEGIN IMMEDIATE");
  try {
    await database.execAsync(statements);
    await database.execAsync("COMMIT");
  } catch (error) {
    await database.execAsync("ROLLBACK");
    throw error;
  }
}

/** Brings the schema to v11 one version at a time, each step in its own transaction. */
export async function migrateWhatsAppDatabase(database: Pick<SqlDatabase, "execAsync" | "getFirstAsync">): Promise<void> {
  const version = await database.getFirstAsync<{ user_version: number }>("PRAGMA user_version", []);
  if (!version || ![0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].includes(version.user_version)) throw new Error("Unsupported WhatsApp database schema");
  // v1 was designed for another stack and never written, so its tables are dropped rather than migrated.
  if (version.user_version < 2) await upgrade(database, `${dropSchemaV1}${schemaV2}PRAGMA user_version = 2;`);
  if (version.user_version < 3) await upgrade(database, upgradeToV3);
  if (version.user_version < 4) await upgrade(database, upgradeToV4);
  if (version.user_version < 5) await upgrade(database, upgradeToV5);
  if (version.user_version < 6) await upgrade(database, upgradeToV6);
  if (version.user_version < 7) await upgrade(database, upgradeToV7);
  if (version.user_version < 8) await upgrade(database, upgradeToV8);
  if (version.user_version < 9) await upgrade(database, upgradeToV9);
  if (version.user_version < 10) await upgrade(database, upgradeToV10);
  if (version.user_version < 11) await upgrade(database, upgradeToV11);
}
