import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { offersContentType, offersDuration, socialChannels, socialContentTypes, socialPublicationLimits } from "@shared/social-publications";
import { log } from "@core/src/shared/infrastructure/logger";
import type { StoredDataError } from "@core/src/features/social-publications/application/errors";
import { parseSocialFormat, type SocialPublication, type SocialPublicationId, type TypedCount } from "@core/src/features/social-publications/domain/social-publication";

export type PublicationRow = Readonly<{
  id: string;
  channel: string;
  contentType: string;
  startedAt: Date;
  durationMinutes: number | null;
  viewCount: number | null;
  saveCount: number | null;
  shareCount: number | null;
}>;
export type StoredFields = Omit<SocialPublication, "companyId" | "productIds">;

const count = z.number().int().min(0).max(socialPublicationLimits.maxCount).nullable();
const rowSchema = z.object({
  id: z.uuid(),
  channel: z.enum(socialChannels),
  contentType: z.enum(socialContentTypes),
  startedAt: z.date(),
  durationMinutes: z.number().int().min(socialPublicationLimits.minDurationMinutes).max(socialPublicationLimits.maxDurationMinutes).nullable(),
  viewCount: count,
  saveCount: count,
  shareCount: count,
}).superRefine((row, context) => {
  if (!offersContentType(row.channel, row.contentType)) context.addIssue({ code: "custom", path: ["contentType"], message: "The channel does not offer the content type." });
  if (row.durationMinutes !== null && !offersDuration(row.contentType)) context.addIssue({ code: "custom", path: ["durationMinutes"], message: "Only a live has a duration." });
});

/** The only place a row that breaks the rules is logged: it becomes INVALID_STORED_DATA with the publication id, never a guess. */
export function parseStoredPublication(row: PublicationRow, companyId: string): Result<StoredFields, StoredDataError> {
  const parsed = rowSchema.safeParse(row);
  const format = parsed.success ? parseSocialFormat(parsed.data.channel, parsed.data.contentType, parsed.data.durationMinutes) : null;
  if (!parsed.success || !format?.success) {
    const field = parsed.success ? "contentType" : String(parsed.error.issues[0]?.path[0] ?? "row");
    log.error({ event: "social_publication_invalid_stored_data", companyId, publicationId: row.id, field }, "social_publication_invalid_stored_data");
    return err({ code: "INVALID_STORED_DATA", message: "A stored publication does not match the rules.", publicationId: row.id as SocialPublicationId });
  }
  const { id, startedAt, viewCount, saveCount, shareCount } = parsed.data;
  return ok({ id: id as SocialPublicationId, format: format.data, startedAt, metrics: { viewCount: viewCount as TypedCount | null, saveCount: saveCount as TypedCount | null, shareCount: shareCount as TypedCount | null } });
}
