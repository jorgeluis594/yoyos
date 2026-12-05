import type { AppError, Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { salesTimeZone } from "@shared/orders-date";
import { socialMetrics } from "@shared/social-publications";
import { instantToWallTime } from "@shared/store-time";
import { err } from "@shared/functional";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { isPersistenceError, type PersistenceError } from "@core/src/features/social-publications/application/errors";
import { afterTransactionCommit, getCompanyId, requireNoActiveTransaction, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { randomBytes, randomUUID } from "node:crypto";
import { isLocale } from "@core/app/locale";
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
import * as connectionRepository from "@core/src/features/social-publications/infrastructure/social-account-connection-repository";
import { startSocialAccountConnection, type StartSocialAccountConnectionInput } from "@core/src/features/social-publications/application/start-social-account-connection";
import { completeSocialAccountConnection, type CompleteSocialAccountConnectionInput, type ConnectionLog } from "@core/src/features/social-publications/application/complete-social-account-connection";
import { disconnectSocialAccount } from "@core/src/features/social-publications/application/disconnect-social-account";
import { readSocialAccountConnection } from "@core/src/features/social-publications/application/read-social-account-connection";
import type { ConnectionAccess } from "@core/src/features/social-publications/application/connection-access";
import type { SocialChannel } from "@shared/social-publications";
import type { SocialAccountConnectionId } from "@core/src/features/social-publications/domain/social-account-connection";
import { openConnectRequest, sealConnectRequest, sealStoredAccess } from "@core/src/features/social-publications/infrastructure/access-seal";
import { socialAccountEnv } from "@core/src/features/social-publications/infrastructure/social-account-env";
import { configuredSocialNetwork } from "@core/src/features/social-publications/infrastructure/social-network";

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

const connectionLog: ConnectionLog = (level, event, fields) => log[level]({ event, ...fields }, event);
const sealUnavailable = { code: "TOKEN_SEAL_UNAVAILABLE", message: "The social account token key is not configured." } as const;
const revokeTimeoutMs = 5_000;
const network = configuredSocialNetwork();

/** Revoking is best effort on the request path: it never holds the answer longer than the timeout. */
async function revokeWithinTimeout(accessToken: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<ReturnType<typeof err<{ code: "SOCIAL_NETWORK_UNAVAILABLE"; message: string }>>>((resolve) => {
    timer = setTimeout(() => resolve(err({ code: "SOCIAL_NETWORK_UNAVAILABLE", message: "The revoke did not answer in time." })), revokeTimeoutMs);
  });
  try { return await Promise.race([network.revokeAccess(accessToken), timeout]); } finally { clearTimeout(timer); }
}

/** Publishes after the connection commits. The event bus loads on first use: its handler registry imports every feature. */
async function requestImport(payload: Readonly<{ companyId: CompanyId; connectionId: SocialAccountConnectionId }>) {
  const { applicationEventBus } = await import("@core/src/composition/event-bus");
  return applicationEventBus().publishEvent("social_account_import_requested", payload);
}

/** The store's connection to a social network: the owner connects, disconnects and reads it from the weekly view. */
export const socialAccounts = {
  /** Seconds a connect request lives; the route sets the request cookie's `Max-Age` from it. */
  requestSeconds: socialAccountEnv.connectRequestSeconds,
  /** Pure preparation of the trip to the network's authorize screen; no database access. A failure is logged once, here. */
  start: (input: StartSocialAccountConnectionInput, access: ConnectionAccess) => {
    const started = startSocialAccountConnection(input, access, {
      newState: () => randomBytes(32).toString("base64url"),
      clock: () => new Date(),
      requestSeconds: socialAccountEnv.connectRequestSeconds,
      isLocale,
      sealRequest: (request) => socialAccountEnv.tokenKey === null ? err(sealUnavailable) : sealConnectRequest(request, socialAccountEnv.tokenKey),
      authorizationUrl: network.authorizationUrl,
    });
    if (!started.success) connectionLog("error", "social_account_connect_failed", { companyId: access.companyId, userId: access.userId, channel: input.channel, stage: "start", errorCode: started.error.code, providerErrorCode: "providerErrorCode" in started.error ? started.error.providerErrorCode : undefined });
    return started;
  },
  complete: (input: CompleteSocialAccountConnectionInput, access: ConnectionAccess) => {
    requireNoActiveTransaction();
    return withTenantIsolation(access.companyId, () => completeSocialAccountConnection(input, access, {
      openRequest: (cookie) => socialAccountEnv.tokenKey === null ? err({ code: "REQUEST_UNREADABLE", message: "The connect request cannot be read." }) : openConnectRequest(cookie, socialAccountEnv.tokenKey),
      clock: () => new Date(),
      exchangeCode: network.exchangeCode,
      readProfile: network.readProfile,
      revokeAccess: revokeWithinTimeout,
      sealAccess: (granted) => socialAccountEnv.tokenKey === null ? err(sealUnavailable) : sealStoredAccess(granted, socialAccountEnv.tokenKey),
      newId: () => randomUUID() as SocialAccountConnectionId,
      transaction,
      saveConnection: connectionRepository.saveConnection,
      requestImport,
      log: connectionLog,
    }));
  },
  disconnect: (input: Readonly<{ channel: SocialChannel }>, access: ConnectionAccess) => {
    requireNoActiveTransaction();
    return withTenantIsolation(access.companyId, () => disconnectSocialAccount(input, access, { transaction, deleteConnection: connectionRepository.deleteConnection, log: connectionLog }));
  },
  read: (input: Readonly<{ channel: SocialChannel }>, access: ConnectionAccess) =>
    withTenantIsolation(access.companyId, () => readSocialAccountConnection(input, access, { findConnectionView: connectionRepository.findConnectionView, log: connectionLog })),
};
