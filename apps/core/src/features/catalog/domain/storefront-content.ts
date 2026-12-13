import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

export type ImageId = string & { readonly __brand: "ImageId" };
/** Trimmed, 1–90 code points, no line breaks. */
export type AnnouncementText = string & { readonly __brand: "AnnouncementText" };
/** Trimmed, 1–160 code points. */
export type HeroAlt = string & { readonly __brand: "HeroAlt" };
/** The store's public chat number: digits with country code, 8 to 15. */
export type ChatPhone = string & { readonly __brand: "ChatPhone" };

export type StoredStorefrontContent = Readonly<{
  announcement: AnnouncementText | null;
  hero: Readonly<{ imageId: ImageId; alt: HeroAlt }> | null;
  homeSections: boolean;
  chatPhone: ChatPhone | null;
}>;
/** What a buyer read returns: the stored content with the hero's public URL instead of its id. */
export type StorefrontContent = Omit<StoredStorefrontContent, "hero"> & Readonly<{ hero: Readonly<{ url: string; alt: HeroAlt }> | null }>;
/** A partial change: `undefined` keeps the stored value, `null` clears it. */
export type StorefrontContentChange = Readonly<{
  announcement?: AnnouncementText | null;
  hero?: Readonly<{ imageId: ImageId; alt: HeroAlt }> | null;
  homeSections?: boolean;
  chatPhone?: ChatPhone | null;
}>;
export type StorefrontContentField = "announcement" | "hero" | "homeSections" | "chatPhone";
export type StorefrontContentError = Readonly<{ code: "INVALID_STOREFRONT_CONTENT"; message: string; invalidFields: readonly StorefrontContentField[] }>;

export const storefrontContentLimits = { announcementLength: 90, heroAltLength: 160, chatPhoneMin: 8, chatPhoneMax: 15 } as const;

const invalid = (field: StorefrontContentField): Result<never, StorefrontContentError> =>
  err({ code: "INVALID_STOREFRONT_CONTENT", message: `Invalid storefront content: ${field}`, invalidFields: [field] });

const codePoints = (value: string) => [...value].length;
const hasLineBreak = (value: string) => /\p{Zl}|\p{Zp}|[\r\n]/u.test(value);
const announcementSchema = z.string().trim().min(1).refine((value) => codePoints(value) <= storefrontContentLimits.announcementLength && !hasLineBreak(value));
const heroAltSchema = z.string().trim().min(1).refine((value) => codePoints(value) <= storefrontContentLimits.heroAltLength);
const chatPhoneSchema = z.string().regex(new RegExp(`^[0-9]{${storefrontContentLimits.chatPhoneMin},${storefrontContentLimits.chatPhoneMax}}$`));
const imageIdSchema = z.uuid();

export function parseAnnouncementText(value: unknown): Result<AnnouncementText, StorefrontContentError> {
  const parsed = announcementSchema.safeParse(value);
  return parsed.success ? ok(parsed.data as AnnouncementText) : invalid("announcement");
}

export function parseChatPhone(value: unknown): Result<ChatPhone, StorefrontContentError> {
  const parsed = chatPhoneSchema.safeParse(value);
  return parsed.success ? ok(parsed.data as ChatPhone) : invalid("chatPhone");
}

/** The hero is one variant: an image with its description, never one without the other. */
export function parseHero(imageId: unknown, alt: unknown): Result<Readonly<{ imageId: ImageId; alt: HeroAlt }>, StorefrontContentError> {
  const id = imageIdSchema.safeParse(imageId);
  const text = heroAltSchema.safeParse(alt);
  return id.success && text.success ? ok({ imageId: id.data as ImageId, alt: text.data as HeroAlt }) : invalid("hero");
}

export type RawStorefrontContentChange = Readonly<{
  announcement?: string | null; heroImageId?: string | null; heroAlt?: string | null; homeSections?: boolean; chatPhone?: string | null;
}>;

/** Parses raw operator input into a change, reporting every invalid field together. `heroImageId: null` clears the hero. */
export function parseStorefrontContentChange(raw: RawStorefrontContentChange): Result<StorefrontContentChange, StorefrontContentError> {
  const invalidFields: StorefrontContentField[] = [];
  const keep = <T>(result: Result<T, StorefrontContentError>): T | undefined => {
    if (result.success) return result.data;
    invalidFields.push(...result.error.invalidFields);
    return undefined;
  };
  const announcement = raw.announcement === undefined || raw.announcement === null ? raw.announcement : keep(parseAnnouncementText(raw.announcement));
  const chatPhone = raw.chatPhone === undefined || raw.chatPhone === null ? raw.chatPhone : keep(parseChatPhone(raw.chatPhone));
  const hero = raw.heroImageId === null && (raw.heroAlt === null || raw.heroAlt === undefined) ? null
    : raw.heroImageId === undefined && raw.heroAlt === undefined ? undefined
    : keep(parseHero(raw.heroImageId, raw.heroAlt));
  if (invalidFields.length > 0) {
    const fields = (["announcement", "hero", "homeSections", "chatPhone"] as const).filter((field) => invalidFields.includes(field));
    return err({ code: "INVALID_STOREFRONT_CONTENT", message: `Invalid storefront content: ${fields.join(", ")}`, invalidFields: fields });
  }
  return ok({
    ...announcement === undefined ? {} : { announcement },
    ...hero === undefined ? {} : { hero },
    ...raw.homeSections === undefined ? {} : { homeSections: raw.homeSections },
    ...chatPhone === undefined ? {} : { chatPhone },
  });
}

const emptyContent: StoredStorefrontContent = { announcement: null, hero: null, homeSections: false, chatPhone: null };
const sameHero = (a: StoredStorefrontContent["hero"], b: StoredStorefrontContent["hero"]) =>
  a === b || (a !== null && b !== null && a.imageId === b.imageId && a.alt === b.alt);

export function mergeStorefrontContent(stored: StoredStorefrontContent | null, change: StorefrontContentChange):
  Readonly<{ content: StoredStorefrontContent; changedFields: readonly StorefrontContentField[] }> {
  const base = stored ?? emptyContent;
  const content: StoredStorefrontContent = {
    announcement: change.announcement === undefined ? base.announcement : change.announcement,
    hero: change.hero === undefined ? base.hero : change.hero,
    homeSections: change.homeSections ?? base.homeSections,
    chatPhone: change.chatPhone === undefined ? base.chatPhone : change.chatPhone,
  };
  const changedFields: StorefrontContentField[] = [
    ...content.announcement !== base.announcement ? ["announcement" as const] : [],
    ...!sameHero(content.hero, base.hero) ? ["hero" as const] : [],
    ...content.homeSections !== base.homeSections ? ["homeSections" as const] : [],
    ...content.chatPhone !== base.chatPhone ? ["chatPhone" as const] : [],
  ];
  return { content, changedFields };
}
