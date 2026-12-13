/** Social publication rules shared by core, web and mobile. Pure: no transport schema, no app imports. */

import type { Result } from "@shared/result";

export const socialChannels = ["tiktok", "instagram", "whatsapp", "facebook"] as const;
export const socialContentTypes = ["live", "video", "photo", "story"] as const;
export const socialMetrics = ["viewCount", "saveCount", "shareCount"] as const;
export type SocialChannel = (typeof socialChannels)[number];
export type SocialContentType = (typeof socialContentTypes)[number];
export type SocialMetric = (typeof socialMetrics)[number];

/** Formats each channel offers, in the order the form shows them. */
export const contentTypesByChannel: Readonly<Record<SocialChannel, readonly SocialContentType[]>> = {
  tiktok: ["live", "video", "photo"],
  instagram: ["live", "video", "photo", "story"],
  facebook: ["live", "video", "photo", "story"],
  whatsapp: ["story"],
};

export function offersContentType(channel: SocialChannel, contentType: SocialContentType): boolean {
  return contentTypesByChannel[channel].includes(contentType);
}

/** live, story: views; video/photo on tiktok and instagram: views, saves, shares; video/photo on facebook: views, shares. */
export function offeredMetrics(channel: SocialChannel, contentType: SocialContentType): readonly SocialMetric[] {
  if (contentType === "live" || contentType === "story") return ["viewCount"];
  return channel === "facebook" ? ["viewCount", "shareCount"] : ["viewCount", "saveCount", "shareCount"];
}

export const offersDuration = (contentType: SocialContentType) => contentType === "live";

/** Initial values, adjustable. */
export const socialPublicationLimits = { maxProducts: 100, minDurationMinutes: 1, maxDurationMinutes: 1440, minDurationSeconds: 1, maxDurationSeconds: 86_400, maxCount: 999_999_999, pageSize: 20 } as const;

type TypedCountError = Readonly<{ code: "NOT_WHOLE" | "NOT_DIGITS" | "TOO_LARGE"; message: string }>;
type TypedDurationError = Readonly<{ code: "NOT_WHOLE" | "OUT_OF_RANGE"; message: string }>;

const plainDigits = /^\d+$/;
const groupedDigits = /^[1-9]\d{0,2}(?:( |\.|,)\d{3}(?:\1\d{3})*)$/; // one separator kind throughout, no leading zero group
const withDecimals = /^\d{1,3}(?:[ .,]\d{3})*[.,]\d{1,2}$|^\d+[.,]\d+$/;

const countFailure = (code: TypedCountError["code"], message: string): Result<never, TypedCountError> => ({ success: false, error: { code, message } });

/** «1200», «1 200», «1.200», «1,200» → 1200; empty → null. */
export function parseTypedCount(text: string): Result<number | null, TypedCountError> {
  const typed = text.trim();
  if (typed === "") return { success: true, data: null };
  const digits = plainDigits.test(typed) ? typed : groupedDigits.test(typed) ? typed.replace(/[ .,]/g, "") : null;
  if (digits === null) {
    return withDecimals.test(typed)
      ? countFailure("NOT_WHOLE", "The count must be a whole number.")
      : countFailure("NOT_DIGITS", "The count must be written in full, with digits only.");
  }
  const significant = digits.replace(/^0+(?=\d)/, "");
  if (significant.length > 9 || Number(significant) > socialPublicationLimits.maxCount) return countFailure("TOO_LARGE", "The count is too large.");
  return { success: true, data: Number(significant) };
}

const durationFailure = (code: TypedDurationError["code"], message: string): Result<never, TypedDurationError> => ({ success: false, error: { code, message } });

/** Hours and minutes as typed → total minutes, or null when both are empty; minutes above 59 carry into hours. */
export function parseTypedDuration(hours: string, minutes: string): Result<number | null, TypedDurationError> {
  const typedHours = hours.trim();
  const typedMinutes = minutes.trim();
  if (typedHours === "" && typedMinutes === "") return { success: true, data: null };
  for (const part of [typedHours, typedMinutes]) {
    if (part !== "" && !plainDigits.test(part)) return durationFailure("NOT_WHOLE", "Hours and minutes must be whole numbers.");
  }
  const outOfRange = durationFailure("OUT_OF_RANGE", "The duration goes from 1 minute to 24 hours.");
  if (typedHours.length > 6 || typedMinutes.length > 6) return outOfRange;
  const total = Number(typedHours || "0") * 60 + Number(typedMinutes || "0");
  if (total < socialPublicationLimits.minDurationMinutes || total > socialPublicationLimits.maxDurationMinutes) return outOfRange;
  return { success: true, data: total };
}

export const splitDuration = (totalMinutes: number) => ({ hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 });
