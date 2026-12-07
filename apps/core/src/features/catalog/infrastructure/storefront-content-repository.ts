import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { inActiveTransaction, prisma, requireActiveTransaction, withLockedForUpdate } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure, transactionFailureStage } from "@core/src/shared/infrastructure/persistence-error";
import type { ReadStorefrontContentError, SetStorefrontContentError } from "@core/src/features/catalog/application/storefront-content";
import {
  parseAnnouncementText, parseChatPhone, parseHero, type StoredStorefrontContent,
} from "@core/src/features/catalog/domain/storefront-content";

const storedRow = z.strictObject({
  announcementText: z.string().nullable(), heroImageId: z.string().nullable(), heroAlt: z.string().nullable(),
  homeSections: z.boolean(), chatPhone: z.string().nullable(),
});
const joinedRow = storedRow.extend({ heroStorageKey: z.string().nullable() });

/** Parses a stored row with the domain parsers; null when the row breaks the domain rules the database also enforces. */
function toContent(row: z.infer<typeof storedRow>): StoredStorefrontContent | null {
  const announcement = row.announcementText === null ? ok(null) : parseAnnouncementText(row.announcementText);
  const chatPhone = row.chatPhone === null ? ok(null) : parseChatPhone(row.chatPhone);
  const hero = row.heroImageId === null && row.heroAlt === null ? ok(null) : parseHero(row.heroImageId, row.heroAlt);
  if (!announcement.success || !chatPhone.success || !hero.success) return null;
  return { announcement: announcement.data, hero: hero.data, homeSections: row.homeSections, chatPhone: chatPhone.data };
}

const readFailed = (companyId: CompanyId, operation: "read_storefront_content", errorCode: "INVALID_STORED_DATA" | "PERSISTENCE_UNAVAILABLE", cause?: unknown) =>
  log.error({ event: "unable_to_read_catalog", companyId, operation, errorCode, ...cause === undefined ? {} : { err: cause } }, "unable_to_read_catalog");

/** One statement: the content row joined to its hero image. Runs under the company context (the table forces RLS). */
export async function loadStorefrontContent(companyId: CompanyId): Promise<Result<Readonly<{ content: StoredStorefrontContent; heroStorageKey: string | null }> | null, ReadStorefrontContentError>> {
  try {
    const rows = await prisma.$queryRaw<unknown[]>`
      SELECT c."announcementText", c."heroImageId"::text AS "heroImageId", c."heroAlt", c."homeSections", c."chatPhone", i."storageKey" AS "heroStorageKey"
      FROM "CompanyStorefrontContent" c
      LEFT JOIN "Image" i ON i."companyId" = c."companyId" AND i.id = c."heroImageId"
      WHERE c."companyId" = ${companyId}::uuid`;
    if (rows.length === 0) return ok(null);
    const row = joinedRow.safeParse(rows[0]);
    const content = row.success ? toContent(row.data) : null;
    if (row.success && content) return ok({ content, heroStorageKey: row.data.heroStorageKey });
    readFailed(companyId, "read_storefront_content", "INVALID_STORED_DATA");
    return err({ code: "INVALID_STORED_DATA", message: "Stored storefront content is invalid" });
  } catch (cause) {
    if (inActiveTransaction() && transactionFailureStage(cause)) throw cause;
    if (!isPersistenceFailure(cause)) throw cause;
    readFailed(companyId, "read_storefront_content", "PERSISTENCE_UNAVAILABLE", cause);
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read storefront content" });
  }
}

const unavailable = (companyId: CompanyId, event: string, cause: unknown): Result<never, SetStorefrontContentError> => {
  log.error({ event, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Storefront content is unavailable" });
};

/** The row locked FOR UPDATE inside the caller's transaction; null when the company has no content row. */
export async function findStorefrontContentForUpdate(companyId: CompanyId): Promise<Result<StoredStorefrontContent | null, SetStorefrontContentError>> {
  requireActiveTransaction(companyId);
  try {
    return await withLockedForUpdate<unknown, Result<StoredStorefrontContent | null, SetStorefrontContentError>>(companyId,
      Prisma.sql`SELECT "announcementText", "heroImageId"::text AS "heroImageId", "heroAlt", "homeSections", "chatPhone" FROM "CompanyStorefrontContent" WHERE "companyId" = ${companyId}::uuid`,
      (found) => {
        if (found === null) return ok(null);
        const row = storedRow.safeParse(found);
        const content = row.success ? toContent(row.data) : null;
        if (content) return ok(content);
        log.error({ event: "unable_to_read_catalog", companyId, operation: "read_storefront_content", errorCode: "INVALID_STORED_DATA" }, "unable_to_read_catalog");
        return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Stored storefront content is invalid" });
      });
  } catch (cause) {
    if (transactionFailureStage(cause) || !isPersistenceFailure(cause)) throw cause;
    return unavailable(companyId, "unable_to_save_storefront_content", cause);
  }
}

export async function saveStorefrontContent(companyId: CompanyId, content: StoredStorefrontContent): Promise<Result<null, SetStorefrontContentError>> {
  const data = { announcementText: content.announcement, heroImageId: content.hero?.imageId ?? null, heroAlt: content.hero?.alt ?? null,
    homeSections: content.homeSections, chatPhone: content.chatPhone };
  try {
    await prisma.companyStorefrontContent.upsert({ where: { companyId }, create: { companyId, ...data }, update: data });
    return ok(null);
  } catch (cause) {
    if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2003") return err({ code: "INVALID_IMAGE", message: "Hero image does not belong to the company" });
    if (transactionFailureStage(cause) || !isPersistenceFailure(cause)) throw cause;
    return unavailable(companyId, "unable_to_save_storefront_content", cause);
  }
}

export async function companyExists(companyId: CompanyId): Promise<Result<boolean, SetStorefrontContentError>> {
  try {
    return ok((await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } })) !== null);
  } catch (cause) {
    if (transactionFailureStage(cause) || !isPersistenceFailure(cause)) throw cause;
    return unavailable(companyId, "unable_to_read_company", cause);
  }
}

/** Under the tenant context: whether the image row is visible, so it belongs to the company. */
export async function imageOwnedByCompany(companyId: CompanyId, imageId: string): Promise<Result<boolean, SetStorefrontContentError>> {
  try {
    return ok((await prisma.image.findFirst({ where: { id: imageId, companyId }, select: { id: true } })) !== null);
  } catch (cause) {
    if (transactionFailureStage(cause) || !isPersistenceFailure(cause)) throw cause;
    return unavailable(companyId, "unable_to_read_image", cause);
  }
}
