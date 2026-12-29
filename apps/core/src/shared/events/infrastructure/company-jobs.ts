import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { systemPrisma } from "@core/src/shared/infrastructure/persistance";

const batchSize = 500;

/**
 * Deletes every stored job of a company, finished and failed ones included. The queue schema has no index by company,
 * so this reads the whole job table once and then deletes by job id.
 */
export async function deleteCompanyJobs(companyId: string): Promise<Result<number, Readonly<{ code: "EVENT_BUS_UNAVAILABLE"; message: string }>>> {
  try {
    const jobs = await systemPrisma.$queryRaw<{ name: string; id: string }[]>`
      SELECT name, id::text AS id FROM pgboss.job WHERE data->'payload'->>'companyId' = ${companyId} ORDER BY name`;
    let deleted = 0;
    for (let start = 0; start < jobs.length; start += batchSize) {
      const batch = jobs.slice(start, start + batchSize);
      for (const name of new Set(batch.map((job) => job.name))) {
        const ids = batch.filter((job) => job.name === name).map((job) => job.id);
        deleted += await systemPrisma.$executeRaw`DELETE FROM pgboss.job WHERE name = ${name} AND id = ANY(${ids}::uuid[])`;
      }
    }
    return ok(deleted);
  } catch (cause) {
    log.warn({ event: "company_jobs_deletion_failed", companyId, err: cause }, "company_jobs_deletion_failed");
    return err({ code: "EVENT_BUS_UNAVAILABLE", message: "Could not delete the company's jobs" });
  }
}
