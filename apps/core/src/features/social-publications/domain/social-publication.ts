import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import {
  offeredMetrics, offersContentType, socialChannels, socialContentTypes, socialMetrics, socialPublicationLimits,
  type SocialChannel, type SocialContentType, type SocialMetric,
} from "@shared/social-publications";
import { parseWallTime, wallTimeToInstant } from "@shared/store-time";
import type { ProductId } from "@core/src/features/products/domain/product";

export type SocialPublicationId = string & { readonly __brand: "SocialPublicationId" };
export type DurationMinutes = number & { readonly __brand: "DurationMinutes" };
/** `1..86 400`. A live keeps whole minutes (stored ×60); an imported video stores whole seconds. */
export type DurationSeconds = number & { readonly __brand: "DurationSeconds" };
/** The network's own id of an imported publication, `1..64` characters. Manual publications have none. */
export type ExternalPublicationId = string & { readonly __brand: "ExternalPublicationId" };
export type TypedCount = number & { readonly __brand: "TypedCount" };

/** A duration exists on a live (whole minutes) and on a video (typed videos always `null`; an imported one has its seconds). */
export type SocialFormat =
  | Readonly<{ channel: SocialChannel; contentType: "live"; durationSeconds: DurationSeconds | null }>
  | Readonly<{ channel: SocialChannel; contentType: "video"; durationSeconds: DurationSeconds | null }>
  | Readonly<{ channel: SocialChannel; contentType: "photo" | "story" }>;
/** `null` means «not entered»; `0` is a typed zero. */
export type SocialMetrics = Readonly<Record<SocialMetric, TypedCount | null>>;

export type SocialPublication = Readonly<{
  id: SocialPublicationId;
  companyId: CompanyId;
  format: SocialFormat;
  startedAt: Date;
  metrics: SocialMetrics;
  productIds: readonly ProductId[];
  /** `null` for a manual publication. */
  externalId: ExternalPublicationId | null;
}>;
/** What an edit replaces: the external id never changes after the first insert. */
export type SocialPublicationChange = Omit<SocialPublication, "companyId" | "externalId">;

/** The use case input: plain primitives the presentation schema has already validated. */
export type SocialPublicationFields = Readonly<{
  channel: string;
  contentType: string;
  startedOn: string;
  startedTime: string;
  durationMinutes: number | null;
  viewCount: number | null;
  saveCount: number | null;
  shareCount: number | null;
  productIds: readonly string[];
}>;

export type StoredFields = Omit<SocialPublication, "companyId" | "productIds">;
/** Read model of the edit form. */
export type SocialPublicationDetail = StoredFields & Readonly<{
  products: readonly Readonly<{ id: ProductId; name: string }>[];
  createdAt: Date;
  updatedAt: Date;
}>;
/** Read model of a list row: at most two product names, in alphabetical order. */
export type SocialPublicationSummary = StoredFields & Readonly<{ shownProducts: Readonly<{ count: number; firstNames: readonly string[] }> }>;

export type SocialPublicationRuleIssue =
  | "INVALID_ID" | "UNKNOWN_CHANNEL" | "UNKNOWN_CONTENT_TYPE" | "CONTENT_TYPE_NOT_OFFERED" | "INVALID_START" | "FUTURE_START"
  | "DURATION_NOT_OFFERED" | "DURATION_OUT_OF_RANGE" | "METRIC_NOT_OFFERED" | "METRIC_OUT_OF_RANGE"
  | "TOO_MANY_PRODUCTS" | "DUPLICATE_PRODUCT" | "INVALID_PRODUCT_ID";
export type SocialPublicationRuleError = Readonly<{ code: "INVALID_SOCIAL_PUBLICATION"; message: string; issue: SocialPublicationRuleIssue; field?: string }>;

const reject = (issue: SocialPublicationRuleIssue, message: string, field?: string): Result<never, SocialPublicationRuleError> =>
  err({ code: "INVALID_SOCIAL_PUBLICATION", message, issue, ...(field === undefined ? {} : { field }) });

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string) => uuidPattern.test(value);

export function parseSocialPublicationId(value: string): Result<SocialPublicationId, SocialPublicationRuleError> {
  return isUuid(value) ? ok(value.toLowerCase() as SocialPublicationId) : reject("INVALID_ID", "The publication id is not valid.", "id");
}

export function parseDurationMinutes(value: number): Result<DurationMinutes, SocialPublicationRuleError> {
  const inRange = Number.isInteger(value) && value >= socialPublicationLimits.minDurationMinutes && value <= socialPublicationLimits.maxDurationMinutes;
  return inRange ? ok(value as DurationMinutes) : reject("DURATION_OUT_OF_RANGE", "The duration goes from 1 minute to 24 hours.", "durationMinutes");
}

export function parseDurationSeconds(value: number): Result<DurationSeconds, SocialPublicationRuleError> {
  const inRange = Number.isInteger(value) && value >= socialPublicationLimits.minDurationSeconds && value <= socialPublicationLimits.maxDurationSeconds;
  return inRange ? ok(value as DurationSeconds) : reject("DURATION_OUT_OF_RANGE", "The duration goes from 1 second to 24 hours.", "durationSeconds");
}

export function parseTypedCount(value: number, field: SocialMetric): Result<TypedCount, SocialPublicationRuleError> {
  const inRange = Number.isInteger(value) && value >= 0 && value <= socialPublicationLimits.maxCount;
  return inRange ? ok(value as TypedCount) : reject("METRIC_OUT_OF_RANGE", "The count must be a whole number from 0 to 999 999 999.", field);
}

function offeredFormat(channel: string, contentType: string): Result<Readonly<{ channel: SocialChannel; contentType: SocialContentType }>, SocialPublicationRuleError> {
  if (!(socialChannels as readonly string[]).includes(channel)) return reject("UNKNOWN_CHANNEL", "The channel is not known.", "channel");
  if (!(socialContentTypes as readonly string[]).includes(contentType)) return reject("UNKNOWN_CONTENT_TYPE", "The content type is not known.", "contentType");
  const known = channel as SocialChannel;
  const type = contentType as SocialContentType;
  return offersContentType(known, type) ? ok({ channel: known, contentType: type }) : reject("CONTENT_TYPE_NOT_OFFERED", "The channel does not offer this content type.", "contentType");
}

/** The typed-input way to build a `SocialFormat`: it rejects a combination the channel does not offer and a typed duration outside a live; a live's minutes are stored as seconds. */
export function parseSocialFormat(channel: string, contentType: string, durationMinutes: number | null): Result<SocialFormat, SocialPublicationRuleError> {
  const offered = offeredFormat(channel, contentType);
  if (!offered.success) return offered;
  const { channel: known, contentType: type } = offered.data;
  if (type === "photo" || type === "story") {
    return durationMinutes === null ? ok({ channel: known, contentType: type }) : reject("DURATION_NOT_OFFERED", "Only a live has a duration.", "durationMinutes");
  }
  if (type === "video") return durationMinutes === null ? ok({ channel: known, contentType: "video", durationSeconds: null }) : reject("DURATION_NOT_OFFERED", "Only a live has a duration.", "durationMinutes");
  if (durationMinutes === null) return ok({ channel: known, contentType: "live", durationSeconds: null });
  const parsed = parseDurationMinutes(durationMinutes);
  return parsed.success ? ok({ channel: known, contentType: "live", durationSeconds: (parsed.data * 60) as DurationSeconds }) : parsed;
}

/** The stored-row way: a live in whole minutes (a multiple of 60 seconds), a video in `1..86 400` seconds, nothing else has a duration. */
export function parseStoredFormat(channel: string, contentType: string, durationSeconds: number | null): Result<SocialFormat, SocialPublicationRuleError> {
  const offered = offeredFormat(channel, contentType);
  if (!offered.success) return offered;
  const { channel: known, contentType: type } = offered.data;
  if (type === "photo" || type === "story") {
    return durationSeconds === null ? ok({ channel: known, contentType: type }) : reject("DURATION_NOT_OFFERED", "Only a live or a video has a duration.", "durationSeconds");
  }
  if (durationSeconds === null) return ok({ channel: known, contentType: type, durationSeconds: null });
  const parsed = parseDurationSeconds(durationSeconds);
  if (!parsed.success) return parsed;
  if (type === "live" && parsed.data % 60 !== 0) return reject("DURATION_OUT_OF_RANGE", "A live keeps whole minutes.", "durationSeconds");
  return ok({ channel: known, contentType: type, durationSeconds: parsed.data });
}

function parseStart(fields: SocialPublicationFields, now: Date, timeZone: string): Result<Date, SocialPublicationRuleError> {
  const wall = parseWallTime(fields.startedOn, fields.startedTime);
  if (!wall.success) return reject("INVALID_START", wall.error.message, wall.error.code === "INVALID_DATE" ? "startedOn" : "startedTime");
  const startedAt = wallTimeToInstant(wall.data, timeZone);
  return startedAt.getTime() <= now.getTime() ? ok(startedAt) : reject("FUTURE_START", "The start cannot be in the future.", "startedTime");
}

function parseMetrics(fields: SocialPublicationFields, format: SocialFormat): Result<SocialMetrics, SocialPublicationRuleError> {
  const offered = offeredMetrics(format.channel, format.contentType);
  const parsed: Record<SocialMetric, TypedCount | null> = { viewCount: null, saveCount: null, shareCount: null };
  for (const metric of socialMetrics) {
    const value = fields[metric];
    if (value === null) continue;
    if (!offered.includes(metric)) return reject("METRIC_NOT_OFFERED", "The format does not offer this metric.", metric);
    const count = parseTypedCount(value, metric);
    if (!count.success) return count;
    parsed[metric] = count.data;
  }
  return ok(parsed);
}

function parseProductIds(ids: readonly string[]): Result<readonly ProductId[], SocialPublicationRuleError> {
  if (ids.some((id) => !isUuid(id))) return reject("INVALID_PRODUCT_ID", "A product id is not valid.", "productIds");
  // PostgreSQL reads a uuid without regard to case, so the same product in two spellings is a repeat.
  const lowered = ids.map((id) => id.toLowerCase() as ProductId);
  if (new Set(lowered).size !== lowered.length) return reject("DUPLICATE_PRODUCT", "A product is repeated.", "productIds");
  if (lowered.length > socialPublicationLimits.maxProducts) return reject("TOO_MANY_PRODUCTS", "Too many products.", "productIds");
  return ok(lowered);
}

type ChangeContext = Readonly<{ id: string; now: Date; timeZone: string }>;
type BuildContext = ChangeContext & Readonly<{ companyId: CompanyId }>;

/** Checks, in order: id, channel and type, their combination, start, duration, metrics and products. No rule repairs input. */
export function buildSocialPublicationChange(fields: SocialPublicationFields, context: ChangeContext): Result<SocialPublicationChange, SocialPublicationRuleError> {
  const id = parseSocialPublicationId(context.id);
  if (!id.success) return id;
  const offered = parseSocialFormat(fields.channel, fields.contentType, null);
  if (!offered.success) return offered;
  const startedAt = parseStart(fields, context.now, context.timeZone);
  if (!startedAt.success) return startedAt;
  const format = parseSocialFormat(fields.channel, fields.contentType, fields.durationMinutes);
  if (!format.success) return format;
  const metrics = parseMetrics(fields, format.data);
  if (!metrics.success) return metrics;
  const productIds = parseProductIds(fields.productIds);
  if (!productIds.success) return productIds;
  return ok({ id: id.data, format: format.data, startedAt: startedAt.data, metrics: metrics.data, productIds: productIds.data });
}

export function buildSocialPublication(fields: SocialPublicationFields, context: BuildContext): Result<SocialPublication, SocialPublicationRuleError> {
  const change = buildSocialPublicationChange(fields, context);
  return change.success ? ok({ ...change.data, companyId: context.companyId, externalId: null }) : change;
}
