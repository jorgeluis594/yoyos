import { migrateWhatsAppDatabase } from "@mobile/features/whatsapp/infrastructure/local-database";
import { openTestDatabase, undoSchemaV10, undoSchemaV11, undoSchemaV9 } from "@mobile/features/whatsapp/infrastructure/node-sqlite-database";
import { createLocalSql } from "@mobile/features/whatsapp/infrastructure/local-sql";
import { createSqliteMessageStore } from "@mobile/features/whatsapp/infrastructure/sqlite-message-store";
import type { CompanyId, WhatsAppChatId } from "@mobile/features/whatsapp/domain/ids";

const tables = async (database: ReturnType<typeof openTestDatabase>) =>
  (await database.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name", [])).map((row) => row.name);
const version = async (database: ReturnType<typeof openTestDatabase>) =>
  (await database.getFirstAsync<{ user_version: number }>("PRAGMA user_version", []))?.user_version;

const v1 = `CREATE TABLE whatsapp_auth_entries (tenant_id TEXT); CREATE TABLE whatsapp_outbox (event_id TEXT); PRAGMA user_version = 1;`;

test("upgrades a v1 database to v11 and drops the unused v1 tables", async () => {
  const database = openTestDatabase();
  await database.execAsync(v1);
  await migrateWhatsAppDatabase(database);
  expect(await tables(database)).toEqual(["whatsapp_account_numbers", "whatsapp_contact_names", "whatsapp_contact_profiles", "whatsapp_identity_mappings", "whatsapp_link_messages", "whatsapp_links", "whatsapp_messages", "whatsapp_pending_identities"]);
  expect(await version(database)).toBe(11);
  database.close();
});

test("creates the v2 schema on a new database", async () => {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  expect(await tables(database)).toEqual(["whatsapp_account_numbers", "whatsapp_contact_names", "whatsapp_contact_profiles", "whatsapp_identity_mappings", "whatsapp_link_messages", "whatsapp_links", "whatsapp_messages", "whatsapp_pending_identities"]);
  database.close();
});

test("opens an existing v11 database without changes", async () => {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  await database.runAsync("INSERT INTO whatsapp_links (id, company_id, linked_by_user_id, started_at) VALUES ('l', 'c', 'u', 1)", []);
  await migrateWhatsAppDatabase(database);
  expect(await database.getFirstAsync("SELECT id FROM whatsapp_links", [])).toMatchObject({ id: "l" });
  expect(await version(database)).toBe(11);
  database.close();
});

test("schema v4 upgrades to v11 keeping every message", async () => {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  await database.execAsync(`${undoSchemaV9} DROP TABLE whatsapp_contact_names; DROP TABLE whatsapp_pending_identities; DROP TABLE whatsapp_identity_mappings; DROP TABLE whatsapp_contact_profiles; PRAGMA user_version = 4;`);
  await database.runAsync("INSERT INTO whatsapp_links (id, company_id, linked_by_user_id, started_at) VALUES ('l', 'c', 'u', 1)", []);
  for (const n of [1, 2, 3]) await database.runAsync(
    `INSERT INTO whatsapp_messages (id, link_id, company_id, account_id, chat_id, whatsapp_message_id, direction, arrival_seq, stored_at, content_type, text, sync_state, next_attempt_at)
     VALUES (?, 'l', 'c', '1@lid', '2@lid', ?, 'incoming', ?, 1, 'text', 'hi', 'pending', 1)`, [`m${n}`, `W${n}`, n]);
  await migrateWhatsAppDatabase(database);
  expect(await version(database)).toBe(11);
  expect(await tables(database)).toEqual(["whatsapp_account_numbers", "whatsapp_contact_names", "whatsapp_contact_profiles", "whatsapp_identity_mappings", "whatsapp_link_messages", "whatsapp_links", "whatsapp_messages", "whatsapp_pending_identities"]);
  expect((await database.getAllAsync<{ id: string }>("SELECT id FROM whatsapp_messages ORDER BY arrival_seq", [])).map((row) => row.id)).toEqual(["m1", "m2", "m3"]);
  database.close();
});

test("refuses to open a database with an unknown user_version", async () => {
  const database = openTestDatabase();
  await database.execAsync("PRAGMA user_version = 12");
  await expect(migrateWhatsAppDatabase(database)).rejects.toThrow("Unsupported WhatsApp database schema");
  database.close();
});

test("rolls back a failed upgrade and leaves user_version at 1", async () => {
  const database = openTestDatabase();
  // A pre-existing table with a v2 name makes the v2 creation fail after the v1 tables were dropped.
  await database.execAsync(`${v1} CREATE TABLE whatsapp_links (id TEXT);`);
  await expect(migrateWhatsAppDatabase(database)).rejects.toThrow();
  expect(await version(database)).toBe(1);
  expect(await tables(database)).toEqual(["whatsapp_auth_entries", "whatsapp_links", "whatsapp_outbox"]);
  database.close();
});

test("a v2 database with pending messages opens as v11 without losing them", async () => {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  await database.execAsync(`${undoSchemaV9} DROP TABLE whatsapp_contact_names; DROP TABLE whatsapp_pending_identities; DROP TABLE whatsapp_identity_mappings; DROP TABLE whatsapp_contact_profiles; ALTER TABLE whatsapp_messages DROP COLUMN core_image_id; PRAGMA user_version = 2;`);
  await database.runAsync("INSERT INTO whatsapp_links (id, company_id, linked_by_user_id, started_at) VALUES ('l', 'c', 'u', 1)", []);
  for (const n of [1, 2]) await database.runAsync(
    `INSERT INTO whatsapp_messages (id, link_id, company_id, account_id, chat_id, whatsapp_message_id, direction, arrival_seq, stored_at, content_type, text, sync_state, next_attempt_at)
     VALUES (?, 'l', 'c', '1@lid', '2@lid', ?, 'incoming', ?, 1, 'text', 'hi', 'pending', 1)`, [`m${n}`, `W${n}`, n]);
  await migrateWhatsAppDatabase(database);
  expect(await version(database)).toBe(11);
  expect(await database.getAllAsync("SELECT id, sync_state, core_image_id FROM whatsapp_messages ORDER BY arrival_seq", []))
    .toEqual([{ id: "m1", sync_state: "pending", core_image_id: null }, { id: "m2", sync_state: "pending", core_image_id: null }]);
  database.close();
});

test("the local database upgrades from schema 5 to 6 keeping mappings", async () => {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  await database.execAsync(`${undoSchemaV9} DROP TABLE whatsapp_contact_names; DROP TABLE whatsapp_contact_profiles; DROP INDEX whatsapp_identity_mappings_chat; ALTER TABLE whatsapp_identity_mappings DROP COLUMN mapped_at; PRAGMA user_version = 5;`);
  await database.runAsync("INSERT INTO whatsapp_identity_mappings (account_id, phone_id, chat_id) VALUES ('1@lid', '51999@s.whatsapp.net', '2@lid')", []);
  await migrateWhatsAppDatabase(database);
  expect(await version(database)).toBe(11);
  expect(await database.getAllAsync("SELECT account_id, phone_id, chat_id, mapped_at FROM whatsapp_identity_mappings", []))
    .toEqual([{ account_id: "1@lid", phone_id: "51999@s.whatsapp.net", chat_id: "2@lid", mapped_at: 0 }]);
  expect(await tables(database)).toContain("whatsapp_contact_profiles");
  database.close();
});

test("migrates a v6 database to v11 keeping messages, mappings and profiles", async () => {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  await database.execAsync(`${undoSchemaV9} DROP INDEX whatsapp_messages_chat_sort; DROP TABLE whatsapp_contact_names; PRAGMA user_version = 6;`);
  await database.runAsync("INSERT INTO whatsapp_links (id, company_id, linked_by_user_id, started_at) VALUES ('l', 'c', 'u', 1)", []);
  for (const chat of ["2", "3", "4"]) {
    await database.runAsync(
      `INSERT INTO whatsapp_messages (id, link_id, company_id, account_id, chat_id, whatsapp_message_id, direction, sent_at, arrival_seq, stored_at, content_type, text, sync_state)
       VALUES (?, 'l', 'c', '1@lid', ?, ?, 'incoming', NULL, ?, 1, 'text', 'hi', 'pending')`, [`m${chat}`, `${chat}@lid`, `W${chat}`, Number(chat)]);
  }
  await database.runAsync("INSERT INTO whatsapp_identity_mappings (account_id, phone_id, chat_id) VALUES ('1@lid', '51987000114@s.whatsapp.net', '2@lid')", []);
  await database.runAsync("INSERT INTO whatsapp_contact_profiles (account_id, chat_id, username) VALUES ('1@lid', '2@lid', '@x')", []);
  await migrateWhatsAppDatabase(database);
  expect(await version(database)).toBe(11);
  expect((await database.getAllAsync("SELECT id FROM whatsapp_messages", [])).length).toBe(3);
  expect((await database.getAllAsync("SELECT * FROM whatsapp_identity_mappings", [])).length).toBe(1);
  expect((await database.getAllAsync("SELECT * FROM whatsapp_contact_profiles", [])).length).toBe(1);
  expect((await database.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index'", [])).map((row) => row.name)).toContain("whatsapp_messages_chat_sort");
  database.close();
});

test("version 8 upgrades to 9 and its messages read as sent", async () => {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  await database.execAsync(`${undoSchemaV9} PRAGMA user_version = 8;`);
  await database.runAsync("INSERT INTO whatsapp_links (id, company_id, linked_by_user_id, started_at) VALUES ('l', 'c', 'u', 1)", []);
  await database.runAsync(
    `INSERT INTO whatsapp_messages (id, link_id, company_id, account_id, chat_id, whatsapp_message_id, direction, sent_at, arrival_seq, stored_at, content_type, text, sync_state, next_attempt_at)
     VALUES ('wa-message:v1:m1', 'l', 'c', '1@lid', '2@lid', 'W1', 'outgoing', 1, 1, 1, 'text', 'hi', 'pending', 1)`, []);
  await migrateWhatsAppDatabase(database);
  expect(await version(database)).toBe(11);
  const store = createSqliteMessageStore(createLocalSql(database), () => "11111111-0000-4000-8000-000000000000");
  expect(await store.listMessages("c" as CompanyId, "2@lid" as WhatsAppChatId, { before: null, limit: 10 })).toMatchObject({ data: [{ send: { kind: "sent" } }] });
  expect(await store.listConversations("c" as CompanyId)).toMatchObject({ data: [{ unsynced: 1, lastMessage: { send: { kind: "sent" } } }] });
  expect(await store.nextPending("c" as CompanyId, new Date(10), 10, "new", true)).toMatchObject({ data: [{ id: "wa-message:v1:m1" }] });
  database.close();
});

test("schema 9 upgrades to 11 with every message as new", async () => {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  await database.execAsync(`${undoSchemaV10} PRAGMA user_version = 9;`);
  await database.runAsync("INSERT INTO whatsapp_links (id, company_id, linked_by_user_id, started_at) VALUES ('l', 'c', 'u', 1)", []);
  await database.runAsync(
    `INSERT INTO whatsapp_messages (id, link_id, company_id, account_id, chat_id, whatsapp_message_id, direction, arrival_seq, stored_at, content_type, text, sync_state, next_attempt_at)
     VALUES ('m1', 'l', 'c', '1@lid', '2@lid', 'W1', 'incoming', 1, 1, 'text', 'hi', 'pending', 1)`, []);
  await database.runAsync("INSERT INTO whatsapp_pending_identities (account_id, phone_id, whatsapp_message_id, draft, received_at) VALUES ('1@lid', 'p', 'W2', 'd', 1)", []);
  await migrateWhatsAppDatabase(database);
  expect(await version(database)).toBe(11);
  expect(await database.getAllAsync("SELECT id, history FROM whatsapp_messages", [])).toEqual([{ id: "m1", history: 0 }]);
  expect(await database.getAllAsync("SELECT history FROM whatsapp_pending_identities", [])).toEqual([{ history: 0 }]);
  database.close();
});

test("updating with a live link keeps it and its messages, as already checked", async () => {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  await database.execAsync(`${undoSchemaV11} PRAGMA user_version = 10;`);
  await database.runAsync("INSERT INTO whatsapp_links (id, company_id, linked_by_user_id, account_id, started_at) VALUES ('l', 'c', 'u', '1@lid', 5)", []);
  await database.runAsync(
    `INSERT INTO whatsapp_messages (id, link_id, company_id, account_id, chat_id, whatsapp_message_id, direction, arrival_seq, stored_at, content_type, text, sync_state, next_attempt_at)
     VALUES ('m1', 'l', 'c', '1@lid', '2@lid', 'W1', 'incoming', 1, 1, 'text', 'hi', 'pending', 1)`, []);
  await migrateWhatsAppDatabase(database);
  expect(await version(database)).toBe(11);
  expect(await database.getAllAsync("SELECT id, ended_at, phone_number, number_checked_at FROM whatsapp_links", [])).toEqual([{ id: "l", ended_at: null, phone_number: null, number_checked_at: 5 }]);
  expect(await database.getAllAsync("SELECT id FROM whatsapp_messages", [])).toEqual([{ id: "m1" }]);
  database.close();
});
