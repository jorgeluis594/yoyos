import pg from "pg";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";

const batchSize = 500;

/** Where the jobs are stored: the address of the event bus provider and of everything else that reaches its schema. */
export const eventBusDatabaseUrl = () => process.env.EVENT_BUS_DATABASE_URL ?? process.env.DATABASE_URL ?? "";

/**
 * Deletes every stored job of a company, finished and failed ones included. The queue schema has no index by company,
 * so this reads the whole job table once and then deletes by job id.
 */
export async function deleteCompanyJobs(companyId: string): Promise<Result<number, Readonly<{ code: "EVENT_BUS_UNAVAILABLE"; message: string }>>> {
  const client = new pg.Client({ connectionString: eventBusDatabaseUrl(), connectionTimeoutMillis: 5_000 });
  // Empty on purpose: the failed query already reports the cause, and without a listener a dropped connection ends the process.
  client.on("error", () => undefined);
  try {
    await client.connect();
    const { rows } = await client.query<{ name: string; id: string }>(
      "SELECT name, id::text AS id FROM pgboss.job WHERE data->'payload'->>'companyId' = $1 ORDER BY name", [companyId]);
    let deleted = 0;
    for (let start = 0; start < rows.length; start += batchSize) {
      const batch = rows.slice(start, start + batchSize);
      for (const name of new Set(batch.map((job) => job.name))) {
        const ids = batch.filter((job) => job.name === name).map((job) => job.id);
        deleted += (await client.query("DELETE FROM pgboss.job WHERE name = $1 AND id = ANY($2::uuid[])", [name, ids])).rowCount ?? 0;
      }
    }
    return ok(deleted);
  } catch (cause) {
    log.warn({ event: "company_jobs_deletion_failed", companyId, err: cause }, "company_jobs_deletion_failed");
    return err({ code: "EVENT_BUS_UNAVAILABLE", message: "Could not delete the company's jobs" });
  } finally {
    await client.end().catch(() => undefined);
  }
}
