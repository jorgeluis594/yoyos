import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { salesTimeZone } from "@shared/orders-date";
import { log } from "@core/src/shared/infrastructure/logger";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { countNewChatsPerBucket, firstMessageReceivedAt } from "@core/src/features/chats/composition";
import { orders } from "@core/src/features/orders";
import { socialPublications, type PublicationWeeksCapabilities } from "@core/src/features/social-publications/composition";
import type { PublicationWeeksAccess, ReadPublicationWeeksError } from "@core/src/features/social-publications/application/read-publication-weeks";
import { weekStartOf, type PublicationWeeks } from "@core/src/features/social-publications/domain/publication-weeks";
import { publicationWeeksJsonSchema, toPublicationWeeksJson, type PublicationWeeksJson } from "@core/src/features/social-publications/presentation/publication-weeks-json";

/** Whole seconds ≥ 0, default 60; 0 disables the cache. An invalid value is a startup error, like the catalog order TTL. */
export function publicationWeeksCacheSeconds(value = process.env.PUBLICATION_WEEKS_CACHE_SECONDS): Result<number, Readonly<{ code: "INVALID_CONFIGURATION"; message: string }>> {
  const parsed = z.coerce.number().int().min(0).default(60).safeParse(value === "" ? undefined : value);
  return parsed.success ? ok(parsed.data) : err({ code: "INVALID_CONFIGURATION", message: "PUBLICATION_WEEKS_CACHE_SECONDS must be a whole number of seconds, 0 or more" });
}

export type PublicationWeeksDependencies = Readonly<{
  read: (access: PublicationWeeksAccess) => Promise<Result<PublicationWeeks, ReadPublicationWeeksError>>;
  cacheSeconds: number;
  clock: () => Date;
  timeZone: string;
}>;

type CacheEntry = Readonly<{ week: string; expiresAt: number; value: PublicationWeeksJson }>;
const failed: PublicationWeeksJson = { state: "failed" };

/**
 * The weekly read as the loader's JSON. It never rejects: a failed result and any thrown error (a repository rethrowing a bug, a mapped value that does not match the loader schema)
 * become `{ state: "failed" }` and are logged once as `publication_weeks_read_failed`. Only successes are cached, per company and current week, for `cacheSeconds`;
 * each process keeps its own cache and there is no single-flight.
 */
export function createPublicationWeeks(deps: PublicationWeeksDependencies) {
  const cache = new Map<CompanyId, CacheEntry>();

  const fail = (access: PublicationWeeksAccess, started: number, fields: Readonly<{ step: string; errorCode: string; err?: unknown }>) => {
    log.error({ event: "publication_weeks_read_failed", companyId: access.companyId, userId: access.userId, ...fields, durationMs: Math.round(performance.now() - started) }, "publication_weeks_read_failed");
    return failed;
  };

  async function read(access: PublicationWeeksAccess): Promise<PublicationWeeksJson> {
    const week = weekStartOf(deps.clock(), deps.timeZone);
    const cached = cache.get(access.companyId);
    if (cached && cached.week === week && cached.expiresAt > deps.clock().getTime()) return cached.value;
    const started = performance.now();
    try {
      const result = await deps.read(access);
      if (!result.success) return fail(access, started, { step: result.error.step, errorCode: result.error.code });
      const value = publicationWeeksJsonSchema.parse(toPublicationWeeksJson(result.data));
      log.info({ event: "publication_weeks_read", companyId: access.companyId, userId: access.userId, state: value.state, weekCount: value.state === "weeks" ? value.weeks.length : 0, durationMs: Math.round(performance.now() - started) }, "publication_weeks_read");
      if (deps.cacheSeconds > 0) {
        const now = deps.clock().getTime();
        for (const [companyId, entry] of cache) if (entry.expiresAt <= now) cache.delete(companyId);
        cache.set(access.companyId, { week, expiresAt: now + deps.cacheSeconds * 1000, value });
      }
      return value;
    } catch (cause) {
      return fail(access, started, { step: "unexpected", errorCode: "UNEXPECTED", err: cause });
    }
  }
  return { read };
}

const cacheSeconds = publicationWeeksCacheSeconds();
if (!cacheSeconds.success) throw new Error(cacheSeconds.error.message);

const capabilities: PublicationWeeksCapabilities = {
  firstMessageReceivedAt: () => firstMessageReceivedAt(),
  countNewChatsPerBucket: (bounds) => countNewChatsPerBucket(bounds),
  countSalesPerBucket: (bounds) => orders.countSalesPerBucket(bounds),
  clock: () => new Date(),
  timeZone: salesTimeZone,
};

/** The uncached read of one company's weeks, in its tenant scope; the cache wraps it below and the integration tests drive it directly. */
export const readCompanyWeeks = (access: PublicationWeeksAccess) => withTenantIsolation(access.companyId, () => socialPublications.weekReads.read(access, capabilities));

export const publicationWeeks = createPublicationWeeks({
  read: readCompanyWeeks,
  cacheSeconds: cacheSeconds.data,
  clock: () => new Date(),
  timeZone: salesTimeZone,
});
