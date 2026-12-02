import type { AppError, Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { salesTimeZone } from "@shared/orders-date";
import { socialMetrics } from "@shared/social-publications";
import { instantToWallTime } from "@shared/store-time";
import { err } from "@shared/functional";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { isPersistenceError, type PersistenceError } from "@core/src/features/social-publications/application/errors";
import { afterTransactionCommit, getCompanyId, requireNoActiveTransaction, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { recordSocialPublication, type RecordSocialPublicationInput, type SocialPublicationAccess } from "@core/src/features/social-publications/application/record-social-publication";
import { editSocialPublication, type EditSocialPublicationInput } from "@core/src/features/social-publications/application/edit-social-publication";
import { deleteSocialPublication } from "@core/src/features/social-publications/application/delete-social-publication";
import { listSocialPublications, type ListSocialPublicationsInput } from "@core/src/features/social-publications/application/list-social-publications";
import { getSocialPublication } from "@core/src/features/social-publications/application/get-social-publication";
import { findSocialPublicationPage, type SocialPublicationPosition } from "@core/src/features/social-publications/application/find-social-publication-page";
import type { SocialFormat, SocialMetrics } from "@core/src/features/social-publications/domain/social-publication";
import { readPublicationWeeks, type PublicationWeeksAccess, type ReadPublicationWeeksDependencies } from "@core/src/features/social-publications/application/read-publication-weeks";
import { publicationWeeksSnapshot } from "@core/src/features/social-publications/infrastructure/publication-weeks-read";
import * as repository from "@core/src/features/social-publications/infrastructure/social-publication-repository";

type Operation = "record" | "edit" | "delete";

/**
 * Every write runs inside one company transaction; the commit log is registered by the adapters, so the re-read after a conflict logs nothing.
 * A database failure while opening, timing out or committing the transaction becomes PERSISTENCE_UNAVAILABLE, like the orders boundary:
 * the caller cannot tell whether a failed commit saved, and `observed` logs it once.
 */
async function transaction<T, E extends AppError>(companyId: CompanyId, work: () => Promise<Result<T, E>>): Promise<Result<T, E | PersistenceError>> {
  if (getCompanyId() !== companyId) throw new Error("Publication company differs from tenant context");
  try {
    return await withinTransaction(work);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "The transaction could not be completed.", stage: "transaction", cause });
  }
}

type Written = Readonly<{ format?: SocialFormat; metrics?: SocialMetrics; productIds?: readonly string[] }>;

function logChanged(access: SocialPublicationAccess, publicationId: string, operation: Operation, started: number, written?: Written) {
  afterTransactionCommit(() => {
    const durationMs = Math.round(performance.now() - started);
    const base = { event: "social_publication_changed", companyId: access.companyId, userId: access.userId, publicationId, operation, durationMs };
    log.info(written?.format === undefined ? base : {
      ...base, channel: written.format.channel, contentType: written.format.contentType, productCount: written.productIds?.length ?? 0,
      metricCount: socialMetrics.filter((metric) => written.metrics?.[metric] != null).length,
    }, "Social publication changed");
  });
}

/** Logs a technical failure once, at the boundary: a result of PERSISTENCE_UNAVAILABLE or a thrown error. Rejections log nothing. */
async function observed<T, E extends AppError>(access: SocialPublicationAccess, publicationId: string, operation: Operation, started: number, run: () => Promise<Result<T, E>>): Promise<Result<T, E>> {
  const failed = (stage: string, errorCode: string, err?: unknown) => log.error(
    { event: "social_publication_write_failed", companyId: access.companyId, userId: access.userId, publicationId, operation, stage, errorCode, durationMs: Math.round(performance.now() - started), err },
    "social_publication_write_failed");
  try {
    const result = await run();
    if (!result.success && isPersistenceError(result.error)) failed(result.error.stage ?? "unknown", "PERSISTENCE_UNAVAILABLE", result.error.cause);
    return result;
  } catch (cause) {
    failed("unexpected", "UNEXPECTED", cause);
    throw cause;
  }
}

async function record(input: RecordSocialPublicationInput, access: SocialPublicationAccess) {
  requireNoActiveTransaction();
  const started = performance.now();
  return withTenantIsolation(access.companyId, () => observed(access, input.id, "record", started, () => recordSocialPublication(input, access, {
    transaction,
    publicationExists: repository.publicationExists,
    insertPublication: async (publication) => {
      const inserted = await repository.insertPublication(publication);
      if (inserted.success) logChanged(access, publication.id, "record", started, publication);
      return inserted;
    },
    clock: () => new Date(),
    timeZone: salesTimeZone,
  })));
}

async function edit(input: EditSocialPublicationInput, access: SocialPublicationAccess) {
  requireNoActiveTransaction();
  const started = performance.now();
  return withTenantIsolation(access.companyId, () => observed(access, input.id, "edit", started, () => editSocialPublication(input, access, {
    transaction,
    replacePublication: async (change) => {
      const replaced = await repository.replacePublication(change);
      if (replaced.success) logChanged(access, change.id, "edit", started, change);
      return replaced;
    },
    clock: () => new Date(),
    timeZone: salesTimeZone,
  })));
}

async function remove(input: Readonly<{ id: string }>, access: SocialPublicationAccess) {
  requireNoActiveTransaction();
  const started = performance.now();
  return withTenantIsolation(access.companyId, () => observed(access, input.id, "delete", started, () => deleteSocialPublication(input, access, {
    transaction,
    deletePublication: async (id) => {
      const deleted = await repository.deletePublication(id);
      if (deleted.success && deleted.data === "deleted") logChanged(access, id, "delete", started);
      return deleted;
    },
  })));
}

/** What the weekly read takes from the other features: their capabilities, wired in `src/composition/publication-weeks.ts`. */
export type PublicationWeeksCapabilities = Pick<ReadPublicationWeeksDependencies, "firstMessageReceivedAt" | "countNewChatsPerBucket" | "countSalesPerBucket" | "clock" | "timeZone">;

/** The weekly read: the publication reads, the budgeted snapshot and the use case. It runs inside the caller's tenant scope. */
const weekReads = {
  read: (access: PublicationWeeksAccess, capabilities: PublicationWeeksCapabilities) => readPublicationWeeks(access, {
    snapshot: publicationWeeksSnapshot,
    firstPublicationStart: repository.firstPublicationStart,
    publicationsStartedBetween: repository.publicationsStartedBetween,
    ...capabilities,
  }),
};

/** The writes and reads of the seller's social publications. `weekReads` is the weekly view. */
export const socialPublications = {
  weekReads,
  record,
  edit,
  delete: remove,
  list: (input: ListSocialPublicationsInput, access: SocialPublicationAccess) =>
    withTenantIsolation(access.companyId, () => listSocialPublications(input, { readPage: repository.readPage })),
  get: (input: Readonly<{ id: string }>, access: SocialPublicationAccess) =>
    withTenantIsolation(access.companyId, () => getSocialPublication(input, { readPublication: repository.readPublication })),
  /** The list page that holds a stored publication. */
  pageOf: (position: SocialPublicationPosition, access: SocialPublicationAccess) =>
    withTenantIsolation(access.companyId, () => findSocialPublicationPage(position, { countBefore: repository.countBefore })),
  /** Core's current day and minute in the store's zone, for the form default and the list's «Hoy»/«Ayer». */
  now: () => instantToWallTime(new Date(), salesTimeZone),
};
