import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { SocialChannel } from "@shared/social-publications";
import {
  parseDurationSeconds, parseTypedCount, type DurationSeconds, type ExternalPublicationId, type SocialPublicationId, type TypedCount,
} from "@core/src/features/social-publications/domain/social-publication";

export type { ExternalPublicationId };

/** What the network adapter returns per item, already validated by its wire schema. `publishedAt` is the network's instant; counts are the network's numbers. */
export type NetworkVideo = Readonly<{
  externalId: string;
  publishedAt: Date | null;
  durationSeconds: number | null;
  viewCount: number | null;
  shareCount: number | null;
}>;

export type ImportedPublication = Readonly<{
  id: SocialPublicationId;
  channel: SocialChannel;
  /** An imported item is always a video; saves are never set and there are no products. */
  contentType: "video";
  externalId: ExternalPublicationId;
  startedAt: Date;
  durationSeconds: DurationSeconds | null;
  /** `null` means «not returned»: the stored value is kept. */
  viewCount: TypedCount | null;
  shareCount: TypedCount | null;
}>;

export type ImportedVideoIssue = "MISSING_ID" | "INVALID_PUBLISHED_AT";
export type InvalidImportedVideo = Readonly<{ code: "INVALID_IMPORTED_VIDEO"; issue: ImportedVideoIssue; message: string }>;

const maxExternalIdLength = 64;

const unknownCount = (value: number | null, field: "viewCount" | "shareCount"): TypedCount | null => {
  if (value === null) return null;
  const parsed = parseTypedCount(value, field);
  return parsed.success ? parsed.data : null;
};

/**
 * An item of the network's video list as a publication. Always a video, never with saves or products. The start keeps the network's second
 * (no wall-time rounding, no «not in the future» rule). A duration of 0, missing or above 24 h and a count that is missing, negative or above the maximum are unknown.
 */
export function importedPublication(video: NetworkVideo, channel: SocialChannel, id: SocialPublicationId): Result<ImportedPublication, InvalidImportedVideo> {
  if (video.externalId.length < 1 || video.externalId.length > maxExternalIdLength) {
    return err({ code: "INVALID_IMPORTED_VIDEO", issue: "MISSING_ID", message: "The video has no usable id." });
  }
  if (video.publishedAt === null || !Number.isFinite(video.publishedAt.getTime()) || video.publishedAt.getTime() <= 0) {
    return err({ code: "INVALID_IMPORTED_VIDEO", issue: "INVALID_PUBLISHED_AT", message: "The video has no valid publication time." });
  }
  const duration = video.durationSeconds === null ? null : parseDurationSeconds(video.durationSeconds);
  return ok({
    id,
    channel,
    contentType: "video",
    externalId: video.externalId as ExternalPublicationId,
    startedAt: video.publishedAt,
    durationSeconds: duration?.success ? duration.data : null,
    viewCount: unknownCount(video.viewCount, "viewCount"),
    shareCount: unknownCount(video.shareCount, "shareCount"),
  });
}
