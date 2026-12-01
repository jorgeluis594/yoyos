import {
  contentTypesByChannel, offeredMetrics, offersContentType, offersDuration, parseTypedCount, parseTypedDuration, socialMetrics, splitDuration,
  type SocialChannel, type SocialContentType, type SocialMetric,
} from "@shared/social-publications";
import { parseWallTime, type WallTime } from "@shared/store-time";
import type { SocialPublicationDetailWire, SocialPublicationWriteRequest } from "@core/src/features/social-publications/presentation/schemas";

export type ShownProduct = Readonly<{ id: string; name: string }>;

/** The form as typed: strings stay strings so a half-typed number is never lost. Hidden fields keep their values. */
export type SocialPublicationDraft = Readonly<{
  channel: SocialChannel | "";
  contentType: SocialContentType | "";
  day: string;
  time: string;
  hours: string;
  minutes: string;
  viewCount: string;
  saveCount: string;
  shareCount: string;
  products: readonly ShownProduct[];
}>;

/** Keys under `socialPublications.form` of the message of each wrong field. */
export type DraftErrorKey =
  | "channelRequired" | "typeRequired" | "dateTimeRequired" | "durationRange" | "durationWhole" | "countWhole" | "countDigits" | "countTooLarge";
export type BuildResult<Built> = Readonly<{ success: true; data: Built }> | Readonly<{ success: false; error: DraftErrors }>;
export type DraftErrors = Readonly<Partial<Record<"channel" | "contentType" | "start" | "duration" | SocialMetric, DraftErrorKey>>>;

export const emptyDraft = (now: WallTime): SocialPublicationDraft => ({
  channel: "", contentType: "", day: now.day, time: now.time, hours: "", minutes: "", viewCount: "", saveCount: "", shareCount: "", products: [],
});

const countText = (count: number | null) => count === null ? "" : String(count);

export function draftOfDetail(detail: SocialPublicationDetailWire): SocialPublicationDraft {
  const duration = detail.durationMinutes === null ? null : splitDuration(detail.durationMinutes);
  return {
    channel: detail.channel, contentType: detail.contentType, day: detail.startedOn, time: detail.startedTime,
    hours: duration && duration.hours > 0 ? String(duration.hours) : "", minutes: duration && duration.minutes > 0 ? String(duration.minutes) : "",
    viewCount: countText(detail.viewCount), saveCount: countText(detail.saveCount), shareCount: countText(detail.shareCount),
    products: detail.products.map(({ id, name }) => ({ id, name })),
  };
}

/** WhatsApp selects its only format; a format the new network does not offer is left unselected; otherwise the format stays. */
export function chooseChannel(draft: SocialPublicationDraft, channel: SocialChannel): SocialPublicationDraft {
  const offered = contentTypesByChannel[channel];
  const contentType = offered.length === 1 ? offered[0] : draft.contentType !== "" && offersContentType(channel, draft.contentType) ? draft.contentType : "";
  return { ...draft, channel, contentType };
}

export const chooseContentType = (draft: SocialPublicationDraft, contentType: SocialContentType): SocialPublicationDraft => ({ ...draft, contentType });

export function visibleFields(draft: SocialPublicationDraft): Readonly<{ duration: boolean; metrics: readonly SocialMetric[] }> {
  if (draft.channel === "" || draft.contentType === "" || !offersContentType(draft.channel, draft.contentType)) return { duration: false, metrics: [] };
  return { duration: offersDuration(draft.contentType), metrics: offeredMetrics(draft.channel, draft.contentType) };
}

const countErrors = { NOT_WHOLE: "countWhole", NOT_DIGITS: "countDigits", TOO_LARGE: "countTooLarge" } as const;
const durationErrors = { NOT_WHOLE: "durationWhole", OUT_OF_RANGE: "durationRange" } as const;

/** Only the fields the chosen format offers are read and sent; the rest of the request is `null`. Core validates every rule again. */
export function buildRequest(draft: SocialPublicationDraft): BuildResult<SocialPublicationWriteRequest> {
  const errors: { -readonly [Key in keyof DraftErrors]: DraftErrors[Key] } = {};
  if (draft.channel === "") errors.channel = "channelRequired";
  if (draft.contentType === "") errors.contentType = "typeRequired";
  if (!parseWallTime(draft.day, draft.time).success) errors.start = "dateTimeRequired";
  const { duration: showsDuration, metrics } = visibleFields(draft);
  let durationMinutes: number | null = null;
  if (showsDuration) {
    const parsed = parseTypedDuration(draft.hours, draft.minutes);
    if (parsed.success) durationMinutes = parsed.data; else errors.duration = durationErrors[parsed.error.code];
  }
  const counts: Record<SocialMetric, number | null> = { viewCount: null, saveCount: null, shareCount: null };
  for (const metric of socialMetrics) {
    if (!metrics.includes(metric)) continue;
    const parsed = parseTypedCount(draft[metric]);
    if (parsed.success) counts[metric] = parsed.data; else errors[metric] = countErrors[parsed.error.code];
  }
  if (Object.keys(errors).length > 0 || draft.channel === "" || draft.contentType === "") return { success: false, error: errors };
  return {
    success: true,
    data: {
      channel: draft.channel, contentType: draft.contentType, startedOn: draft.day, startedTime: draft.time, durationMinutes, ...counts,
      productIds: draft.products.map((product) => product.id).sort(),
    },
  };
}

/** The create request: the same body plus the id the create will use, so a repeat of it never saves twice. */
export function buildCreateRequest(draft: SocialPublicationDraft, id: string): BuildResult<SocialPublicationWriteRequest & Readonly<{ id: string }>> {
  const built = buildRequest(draft);
  return built.success ? { success: true, data: { id, ...built.data } } : built;
}

/** «2000», and «8:05» are read as 20:00 and 08:05 when leaving the field; anything else is left as typed. */
export function normalizeTime(draft: SocialPublicationDraft): SocialPublicationDraft {
  const typed = /^(\d{1,2}):(\d{2})$/.exec(draft.time.trim()) ?? /^(\d{1,2})(\d{2})$/.exec(draft.time.trim());
  if (!typed) return draft;
  const time = `${typed[1].padStart(2, "0")}:${typed[2]}`;
  return time === draft.time || !parseWallTime("2000-01-01", time).success ? draft : { ...draft, time };
}

/** «90» minutes become «1» h «30» min when leaving the field; anything that does not parse is left as typed. */
export function normalizeDuration(draft: SocialPublicationDraft): SocialPublicationDraft {
  const parsed = parseTypedDuration(draft.hours, draft.minutes);
  if (!parsed.success || parsed.data === null) return draft;
  const { hours, minutes } = splitDuration(parsed.data);
  const next = { hours: hours > 0 ? String(hours) : "", minutes: minutes > 0 ? String(minutes) : "" };
  return next.hours === draft.hours && next.minutes === draft.minutes ? draft : { ...draft, ...next };
}

/** Compares what would be sent, so an equal value written differently («1 200», «1200») or a hidden field is not a change. */
export function isDraftDirty(initial: SocialPublicationDraft, current: SocialPublicationDraft): boolean {
  const before = buildRequest(initial);
  const after = buildRequest(current);
  if (before.success && after.success) return JSON.stringify(before.data) !== JSON.stringify(after.data);
  return JSON.stringify(initial) !== JSON.stringify(current);
}
