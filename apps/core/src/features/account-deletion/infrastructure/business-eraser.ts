import pg from "pg";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { companyTables } from "@core/src/features/account-deletion/infrastructure/company-tables";

export type BusinessToDelete = Readonly<{
  name: string;
  country: string;
  /** `createdOn` is the day the account was created, as YYYY-MM-DD. */
  people: readonly Readonly<{ name: string; email: string; role: string | null; active: boolean; createdOn: string }>[];
  /** Tables that hold something of the business, with how many rows. */
  rows: readonly Readonly<{ table: string; count: number }>[];
  files: number;
}>;
export type BusinessDeletionError = Readonly<{ code: "BUSINESS_NOT_FOUND" | "DELETION_FAILED"; message: string }>;

export type BusinessEraserDependencies = Readonly<{
  /** A file that does not exist counts as deleted. */
  deleteFile: (storageKey: string) => Promise<Result<unknown, Readonly<{ message: string }>>>;
  deleteJobs: (companyId: string) => Promise<Result<unknown, Readonly<{ message: string }>>>;
}>;

const filesAtOnce = 10;
const notFound = () => err<BusinessDeletionError>({ code: "BUSINESS_NOT_FOUND", message: "No business with that id" });
/** An emptied row is an account already deleted. */
const peopleQuery = `SELECT name, email, "companyRole"::text AS role, "companyAccessActive" AS active, to_char("createdAt", 'YYYY-MM-DD') AS "createdOn" FROM "user" WHERE "companyId" = $1 AND "deletedAt" IS NULL ORDER BY name`;

async function deleteFiles(keys: readonly string[], deleteFile: BusinessEraserDependencies["deleteFile"]) {
  for (let start = 0; start < keys.length; start += filesAtOnce) {
    const results = await Promise.all(keys.slice(start, start + filesAtOnce).map(deleteFile));
    const failed = results.find((result) => !result.success);
    if (failed && !failed.success) throw new Error(`Unable to delete a file: ${failed.error.message}`);
  }
}

/**
 * The deletion command's own adapter, opened with the administrator role of `MIGRATION_DATABASE_URL`: the app role
 * cannot delete stock history or business features. Never composed into the app. That role is a superuser, so RLS does
 * not filter it: every statement names the company.
 */
export function createBusinessEraser(connectionString: string, deps: BusinessEraserDependencies) {
  async function inTransaction<T>(companyId: string, work: (db: pg.Client) => Promise<Result<T, BusinessDeletionError>>): Promise<Result<T, BusinessDeletionError>> {
    const db = new pg.Client({ connectionString, connectionTimeoutMillis: 5_000 });
    // Empty on purpose: the failed query already reports the cause.
    db.on("error", () => undefined);
    try {
      await db.connect();
      await db.query("BEGIN");
      await db.query("SET LOCAL lock_timeout = '10s'");
      const result = await work(db);
      await db.query("COMMIT");
      return result;
    } catch (cause) {
      log.error({ event: "business_deletion_failed", companyId, err: cause }, "business_deletion_failed");
      return err({ code: "DELETION_FAILED", message: cause instanceof Error ? cause.message : "Unknown failure" });
    } finally {
      // Closing an open transaction rolls it back.
      await db.end().catch(() => undefined);
    }
  }
  const storageKeys = async (db: pg.Client, companyId: string) =>
    (await db.query<{ storageKey: string }>(`SELECT "storageKey" FROM "Image" WHERE "companyId" = $1
      UNION ALL SELECT "audioKey" FROM "ChatMessage" WHERE "companyId" = $1 AND "audioKey" IS NOT NULL`, [companyId])).rows.map((row) => row.storageKey);

  return {
    /** What would be deleted, without deleting it. */
    preview: (companyId: string) => inTransaction<BusinessToDelete>(companyId, async (db) => {
      const [company] = (await db.query<{ name: string; country: string }>(`SELECT name, country::text AS country FROM "Company" WHERE id = $1`, [companyId])).rows;
      if (!company) return notFound();
      const people = (await db.query<BusinessToDelete["people"][number]>(peopleQuery, [companyId])).rows;
      const rows: { table: string; count: number }[] = [];
      for (const table of companyTables) {
        const [{ count }] = (await db.query<{ count: number }>(`SELECT count(*)::int AS count FROM "${table}" WHERE "companyId" = $1`, [companyId])).rows;
        if (count > 0) rows.push({ table, count });
      }
      return ok({ ...company, people, rows, files: (await storageKeys(db, companyId)).length });
    }),

    /**
     * Deletes everything of the business in one transaction, so it is all or nothing. Files and queued jobs are outside
     * it and go first: the rows are the only record of the files, and running it again finishes what was left.
     */
    erase: (companyId: string) => inTransaction<null>(companyId, async (db) => {
      // Holds back the business's new sales and uploads until the commit.
      if ((await db.query(`SELECT 1 FROM "Company" WHERE id = $1 FOR UPDATE`, [companyId])).rowCount === 0) return notFound();
      await deleteFiles(await storageKeys(db, companyId), deps.deleteFile);
      const jobs = await deps.deleteJobs(companyId);
      if (!jobs.success) throw new Error(jobs.error.message);
      // The names come from the constant list, never from the command's arguments.
      for (const table of companyTables) await db.query(`DELETE FROM "${table}" WHERE "companyId" = $1`, [companyId]);
      const people = (await db.query<{ id: string; email: string }>(`SELECT id, email FROM "user" WHERE "companyId" = $1 FOR UPDATE`, [companyId])).rows;
      const ids = people.map((person) => person.id);
      // An assistant's registration can serve other people, and deleting a person cascades to it.
      await db.query(`UPDATE "oauthClient" SET "userId" = NULL WHERE "userId" = ANY($1)`, [ids]);
      await db.query(`DELETE FROM verification WHERE identifier = ANY($1) OR value = ANY($1)`, [[...ids, ...people.map((person) => person.email)]]);
      // Sessions, sign-ins, push devices and tokens cascade with the person.
      await db.query(`DELETE FROM "user" WHERE "companyId" = $1`, [companyId]);
      await db.query(`DELETE FROM "Company" WHERE id = $1`, [companyId]);
      return ok(null);
    }),
  };
}

export type BusinessEraser = ReturnType<typeof createBusinessEraser>;
