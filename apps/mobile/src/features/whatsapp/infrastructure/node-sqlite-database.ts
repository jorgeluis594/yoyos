import type { SqlDatabase } from "@mobile/features/whatsapp/infrastructure/local-sql";

/** Test-only: a real SQLite (Node's built-in) exposed through the adapters' database interface. */
export function openTestDatabase(): SqlDatabase & Readonly<{ close(): void }> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  return {
    execAsync: async (sql) => { database.exec(sql); },
    runAsync: async (sql, params) => ({ changes: Number(database.prepare(sql).run(...(params as never[])).changes) }),
    getFirstAsync: async <T>(sql: string, params: unknown[]) => (database.prepare(sql).get(...(params as never[])) as T | undefined) ?? null,
    getAllAsync: async <T>(sql: string, params: unknown[]) => database.prepare(sql).all(...(params as never[])) as T[],
    close: () => database.close(),
  };
}

/** Test-only: takes a migrated database back to the shape of schema 8, so an older version can be faked from it. */
export const undoSchemaV9 = `
  DROP TABLE whatsapp_link_messages; DROP INDEX whatsapp_messages_sending;
  ALTER TABLE whatsapp_messages DROP COLUMN send_state; ALTER TABLE whatsapp_messages DROP COLUMN send_may_have_arrived;
  ALTER TABLE whatsapp_messages DROP COLUMN send_delivered; ALTER TABLE whatsapp_messages DROP COLUMN sent_by_user_id;
`;
