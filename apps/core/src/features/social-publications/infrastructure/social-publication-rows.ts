import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { offeredMetrics, offersContentType, socialChannels, socialContentTypes, socialMetrics, socialPublicationLimits } from "@shared/social-publications";
import { log } from "@core/src/shared/infrastructure/logger";
import type { StoredDataError } from "@core/src/features/social-publications/application/errors";
import { isUuid, parseStoredFormat, parseTypedCount, type ExternalPublicationId, type SocialMetrics, type SocialPublicationId, type StoredFields } from "@core/src/features/social-publications/domain/social-publication";

export type PublicationRow = Readonly<{
  id: string;
  channel: string;
  contentType: string;
  startedAt: Date;
  durationSeconds: number | null;
  viewCount: number | null;
  saveCount: number | null;
  shareCount: number | null;
  externalId: string | null;
}>;

const count = z.number().int().min(0).max(socialPublicationLimits.maxCount).nullable();
const rowSchema = z.object({
  id: z.string().refine(isUuid), // the same check as the domain, so a stored id is never stricter than a written one
  channel: z.enum(socialChannels),
  contentType: z.enum(socialContentTypes),
  startedAt: z.date(),
  durationSeconds: z.number().int().min(socialPublicationLimits.minDurationSeconds).max(socialPublicationLimits.maxDurationSeconds).nullable(),
  viewCount: count,
  saveCount: count,
  shareCount: count,
  externalId: z.string().min(1).max(64).nullable(),
}).superRefine((row, context) => {
  if (!offersContentType(row.channel, row.contentType)) context.addIssue({ code: "custom", path: ["contentType"], message: "The channel does not offer the content type." });
  if (!offersContentType(row.channel, row.contentType)) return;
  const offered = offeredMetrics(row.channel, row.contentType);
  for (const metric of socialMetrics) {
    if (row[metric] !== null && !offered.includes(metric)) context.addIssue({ code: "custom", path: [metric], message: "The format does not offer the metric." });
  }
});

/** The only place a row that breaks the rules is logged: it becomes INVALID_STORED_DATA with the publication id, never a guess. */
export function parseStoredPublication(row: PublicationRow, companyId: string): Result<StoredFields, StoredDataError> {
  const parsed = rowSchema.safeParse(row);
  const format = parsed.success ? parseStoredFormat(parsed.data.channel, parsed.data.contentType, parsed.data.durationSeconds) : null;
  const metrics = parsed.success ? parseMetrics(parsed.data) : null;
  if (!parsed.success || !format?.success || !metrics) {
    const field = parsed.success ? (format?.success === false ? format.error.field ?? "contentType" : "contentType") : String(parsed.error.issues[0]?.path[0] ?? "row");
    log.error({ event: "social_publication_invalid_stored_data", companyId, publicationId: row.id, field }, "social_publication_invalid_stored_data");
    return err({ code: "INVALID_STORED_DATA", message: "A stored publication does not match the rules.", publicationId: row.id as SocialPublicationId });
  }
  return ok({ id: parsed.data.id.toLowerCase() as SocialPublicationId, format: format.data, startedAt: parsed.data.startedAt, metrics, externalId: parsed.data.externalId as ExternalPublicationId | null });
}

function parseMetrics(row: Pick<PublicationRow, "viewCount" | "saveCount" | "shareCount">): SocialMetrics | null {
  const view = row.viewCount === null ? ok(null) : parseTypedCount(row.viewCount, "viewCount");
  const save = row.saveCount === null ? ok(null) : parseTypedCount(row.saveCount, "saveCount");
  const share = row.shareCount === null ? ok(null) : parseTypedCount(row.shareCount, "shareCount");
  return view.success && save.success && share.success ? { viewCount: view.data, saveCount: save.data, shareCount: share.data } : null;
}
