import { describe, expect, test } from "vitest";
import {
  chooseChannel, chooseContentType, draftOfDetail, emptyDraft, isDraftDirty, normalizeDuration, normalizeTime, buildRequest, visibleFields,
  type SocialPublicationDraft,
} from "@core/src/features/social-publications/presentation/social-publication-draft";
import type { SocialPublicationDetailWire } from "@core/src/features/social-publications/presentation/schemas";

const now = { day: "2026-12-01", time: "09:15" };
const id = "00000000-0000-4000-8000-000000000001";
const withChoice = (channel: "instagram" | "tiktok" | "facebook", type: "video" | "live" | "story"): SocialPublicationDraft =>
  chooseContentType(chooseChannel(emptyDraft(now), channel), type);
const requestOf = (draft: SocialPublicationDraft) => {
  const built = buildRequest(draft, id);
  if (!built.success) throw new Error(`draft rejected: ${JSON.stringify(built.error)}`);
  return built.data;
};

describe("social publication draft", () => {
  test("starts with nothing chosen and the default day and time", () => {
    expect(emptyDraft(now)).toMatchObject({ channel: "", contentType: "", day: "2026-12-01", time: "09:15", products: [] });
  });

  test("choosing whatsapp selects story", () => {
    const draft = chooseChannel(emptyDraft(now), "whatsapp");
    expect(draft.contentType).toBe("story");
    expect(visibleFields(draft)).toEqual({ duration: false, metrics: ["viewCount"] });
  });

  test("switching instagram story to tiktok clears the type", () => {
    const draft = chooseChannel(withChoice("instagram", "story"), "tiktok");
    expect(draft.channel).toBe("tiktok");
    expect(draft.contentType).toBe("");
  });

  test("switching instagram video to facebook keeps the type and hides saves, and switching back shows 35 again", () => {
    const typed = { ...withChoice("instagram", "video"), saveCount: "35" };
    const facebook = chooseChannel(typed, "facebook");
    expect(facebook.contentType).toBe("video");
    expect(visibleFields(facebook).metrics).toEqual(["viewCount", "shareCount"]);
    const back = chooseChannel(facebook, "instagram");
    expect(visibleFields(back).metrics).toEqual(["viewCount", "saveCount", "shareCount"]);
    expect(back.saveCount).toBe("35");
  });

  test("builds the request without saves for a facebook video typed with saves", () => {
    const draft = { ...chooseChannel({ ...withChoice("instagram", "video"), saveCount: "35", viewCount: "1.200" }, "facebook") };
    expect(requestOf(draft)).toEqual({
      id, channel: "facebook", contentType: "video", startedOn: "2026-12-01", startedTime: "09:15", durationMinutes: null,
      viewCount: 1200, saveCount: null, shareCount: null, productIds: [],
    });
  });

  test("builds the request without duration for a video typed as a live of 2 h", () => {
    const live = { ...withChoice("tiktok", "live"), hours: "2" };
    expect(requestOf(live).durationMinutes).toBe(120);
    expect(requestOf(chooseContentType(live, "video")).durationMinutes).toBeNull();
  });

  test("keeps a typed zero and sends an empty metric as null", () => {
    const request = requestOf({ ...withChoice("instagram", "video"), viewCount: "", saveCount: "0" });
    expect(request.viewCount).toBeNull();
    expect(request.saveCount).toBe(0);
  });

  test("reports each missing or wrong field with its message key", () => {
    expect(buildRequest(emptyDraft(now), id)).toEqual({ success: false, error: { channel: "channelRequired", contentType: "typeRequired" } });
    const wrong = { ...withChoice("tiktok", "live"), day: "", hours: "1,5", viewCount: "1.2k" };
    expect(buildRequest(wrong, id)).toEqual({ success: false, error: { start: "dateTimeRequired", duration: "durationWhole", viewCount: "countDigits" } });
    expect(buildRequest({ ...withChoice("tiktok", "live"), hours: "0", minutes: "0" }, id)).toEqual({ success: false, error: { duration: "durationRange" } });
    expect(buildRequest({ ...withChoice("tiktok", "video"), saveCount: "1,5", shareCount: "1000000000" }, id)).toEqual({ success: false, error: { saveCount: "countWhole", shareCount: "countTooLarge" } });
  });

  test("rejects a malformed time and a day that is not on the calendar", () => {
    expect(buildRequest({ ...withChoice("tiktok", "video"), time: "24:00" }, id)).toEqual({ success: false, error: { start: "dateTimeRequired" } });
    expect(buildRequest({ ...withChoice("tiktok", "video"), day: "2026-02-30" }, id)).toEqual({ success: false, error: { start: "dateTimeRequired" } });
  });

  test("reads a time typed without the colon or the leading zero", () => {
    const typed = (time: string) => normalizeTime({ ...withChoice("tiktok", "video"), time }).time;
    expect(typed("2000")).toBe("20:00");
    expect(typed("805")).toBe("08:05");
    expect(typed("8:05")).toBe("08:05");
    expect(typed("20:00")).toBe("20:00");
    expect(typed("2500")).toBe("2500");
    expect(typed("abc")).toBe("abc");
  });

  test("ignores errors in fields the format hides", () => {
    const hidden = { ...withChoice("instagram", "story"), hours: "abc", saveCount: "x" };
    expect(buildRequest(hidden, id).success).toBe(true);
  });

  test("rewrites minutes above 59 as hours and minutes", () => {
    expect(normalizeDuration({ ...withChoice("tiktok", "live"), hours: "", minutes: "90" })).toMatchObject({ hours: "1", minutes: "30" });
    expect(normalizeDuration({ ...withChoice("tiktok", "live"), hours: "2", minutes: "90" })).toMatchObject({ hours: "3", minutes: "30" });
    const invalid = { ...withChoice("tiktok", "live"), hours: "0", minutes: "0" };
    expect(normalizeDuration(invalid)).toBe(invalid);
  });

  test("a create is dirty only after a change", () => {
    const initial = emptyDraft(now);
    expect(isDraftDirty(initial, initial)).toBe(false);
    expect(isDraftDirty(initial, chooseChannel(initial, "whatsapp"))).toBe(true);
  });

  const detail: SocialPublicationDetailWire = {
    id, channel: "tiktok", contentType: "live", startedAt: "2026-12-01T01:00:00.000Z", startedOn: "2026-11-30", startedTime: "20:00",
    durationMinutes: 120, viewCount: 1200, saveCount: null, shareCount: null,
    products: [{ id: "00000000-0000-4000-8000-0000000000aa", name: "Casaca Denver" }],
    createdAt: "2026-12-01T01:10:00.000Z", updatedAt: "2026-12-01T01:10:00.000Z",
  };

  test("an edit with no change is not dirty", () => {
    const loaded = draftOfDetail(detail);
    expect(loaded).toMatchObject({ day: "2026-11-30", time: "20:00", hours: "2", minutes: "", viewCount: "1200" });
    expect(isDraftDirty(loaded, { ...loaded })).toBe(false);
    expect(isDraftDirty(loaded, { ...loaded, hours: "1", minutes: "60" })).toBe(false);
    expect(isDraftDirty(loaded, { ...loaded, hours: "", minutes: "120" })).toBe(false);
    expect(isDraftDirty(loaded, { ...loaded, viewCount: "1 200" })).toBe(false);
    expect(isDraftDirty(loaded, { ...loaded, viewCount: "1300" })).toBe(true);
  });

  test("a change in a hidden field is not a change of the edit", () => {
    const loaded = draftOfDetail({ ...detail, contentType: "video", durationMinutes: null });
    expect(isDraftDirty(loaded, { ...loaded, hours: "3" })).toBe(false);
  });
});
