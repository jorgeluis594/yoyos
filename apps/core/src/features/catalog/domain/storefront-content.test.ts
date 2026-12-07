import { expect, test } from "vitest";
import {
  mergeStorefrontContent, parseChatPhone, parseHero, parseStorefrontContentChange,
  type AnnouncementText, type ChatPhone, type HeroAlt, type ImageId, type StoredStorefrontContent,
} from "@core/src/features/catalog/domain/storefront-content";

const image = "00000000-0000-4000-8000-000000000001" as ImageId;
const stored: StoredStorefrontContent = {
  announcement: "Envíos a todo el Perú 🚚" as AnnouncementText, hero: { imageId: image, alt: "Vestidos de temporada" as HeroAlt },
  homeSections: true, chatPhone: "51987654321" as ChatPhone,
};

test("accepts an announcement of 90 characters counting an emoji as one", () => {
  const ninety = `${"a".repeat(89)}🚚`;
  expect(parseStorefrontContentChange({ announcement: ninety })).toMatchObject({ success: true, data: { announcement: ninety } });
});

test("rejects an announcement of 91 characters or with a line break", () => {
  for (const announcement of ["a".repeat(91), "uno\ndos", "   "]) {
    expect(parseStorefrontContentChange({ announcement })).toMatchObject({ success: false, error: { code: "INVALID_STOREFRONT_CONTENT", invalidFields: ["announcement"] } });
  }
});

test("rejects a hero without description and a description longer than 160 characters", () => {
  expect(parseStorefrontContentChange({ heroImageId: image })).toMatchObject({ success: false, error: { invalidFields: ["hero"] } });
  expect(parseStorefrontContentChange({ heroAlt: "Vestidos" })).toMatchObject({ success: false, error: { invalidFields: ["hero"] } });
  expect(parseHero(image, "a".repeat(161))).toMatchObject({ success: false, error: { invalidFields: ["hero"] } });
  expect(parseHero(image, "a".repeat(160)).success).toBe(true);
  expect(parseHero("not-an-id", "Vestidos").success).toBe(false);
});

test("accepts 51987654321 and rejects +51 987 654 321, 7 digits and 16 digits", () => {
  expect(parseChatPhone("51987654321")).toMatchObject({ success: true, data: "51987654321" });
  for (const value of ["+51 987 654 321", "1234567", "1".repeat(16)]) {
    expect(parseChatPhone(value)).toMatchObject({ success: false, error: { invalidFields: ["chatPhone"] } });
  }
});

test("reports every invalid field of one change together", () => {
  expect(parseStorefrontContentChange({ announcement: "a".repeat(91), chatPhone: "12" })).toMatchObject({
    success: false, error: { invalidFields: ["announcement", "chatPhone"] } });
});

test("keeps every stored field the input leaves undefined and clears the ones set to null", () => {
  const merged = mergeStorefrontContent(stored, { announcement: null, homeSections: false });
  expect(merged.content).toEqual({ ...stored, announcement: null, homeSections: false });
  expect(merged.changedFields).toEqual(["announcement", "homeSections"]);
  expect(mergeStorefrontContent(null, { chatPhone: "51987654321" as ChatPhone }).content).toEqual({
    announcement: null, hero: null, homeSections: false, chatPhone: "51987654321" });
});

test("reports no changed field when the input repeats the stored values", () => {
  const merged = mergeStorefrontContent(stored, { announcement: stored.announcement, hero: { ...stored.hero! }, homeSections: true, chatPhone: stored.chatPhone });
  expect(merged.changedFields).toEqual([]);
  expect(merged.content).toEqual(stored);
});
