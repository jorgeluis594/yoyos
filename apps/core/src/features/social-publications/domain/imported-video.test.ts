import { expect, test } from "vitest";
import { importedPublication, type NetworkVideo } from "@core/src/features/social-publications/domain/imported-video";
import type { SocialPublicationId } from "@core/src/features/social-publications/domain/social-publication";

const id = "44444444-4444-4444-8444-444444444444" as SocialPublicationId;
const video = (changes: Partial<NetworkVideo> = {}): NetworkVideo => ({ externalId: "7301", publishedAt: new Date(1_764_000_000 * 1000), durationSeconds: 15, viewCount: 4600, shareCount: 12, ...changes });
const imported = (changes: Partial<NetworkVideo> = {}) => {
  const result = importedPublication(video(changes), "tiktok", id);
  if (!result.success) throw new Error(`rejected: ${result.error.issue}`);
  return result.data;
};

test("an imported video keeps its start to the second and its duration in seconds", () => {
  expect(imported()).toMatchObject({ id, externalId: "7301", startedAt: new Date("2025-11-24T16:00:00.000Z"), durationSeconds: 15, viewCount: 4600, shareCount: 12 });
  expect(imported({ publishedAt: new Date(1_764_000_037 * 1000) }).startedAt.getUTCSeconds()).toBe(37);
});

test("an imported video with duration 0, missing or above 24 hours has no duration", () => {
  for (const durationSeconds of [0, null, 86_401, -3, 1.5]) expect(imported({ durationSeconds }).durationSeconds).toBeNull();
  expect(imported({ durationSeconds: 86_400 }).durationSeconds).toBe(86_400);
});

test("an imported video with a count above 999 999 999 leaves that count unknown", () => {
  expect(imported({ viewCount: 1_000_000_000, shareCount: 3 })).toMatchObject({ viewCount: null, shareCount: 3 });
  expect(imported({ viewCount: null, shareCount: -1 })).toMatchObject({ viewCount: null, shareCount: null });
  expect(imported({ viewCount: 0 }).viewCount).toBe(0);
});

test("an imported video without id or with an invalid publication time is rejected with its issue", () => {
  const issue = (changes: Partial<NetworkVideo>) => {
    const result = importedPublication(video(changes), "tiktok", id);
    return result.success ? null : result.error.issue;
  };
  expect(issue({ externalId: "" })).toBe("MISSING_ID");
  expect(issue({ externalId: "9".repeat(65) })).toBe("MISSING_ID");
  expect(issue({ publishedAt: null })).toBe("INVALID_PUBLISHED_AT");
  expect(issue({ publishedAt: new Date(0) })).toBe("INVALID_PUBLISHED_AT");
  expect(issue({ publishedAt: new Date(Number.NaN) })).toBe("INVALID_PUBLISHED_AT");
});

test("an imported item is always a TikTok video with no saves and no products", () => {
  const publication = imported();
  expect(publication).toMatchObject({ channel: "tiktok", contentType: "video" });
  expect(publication).not.toHaveProperty("saveCount");
  expect(publication).not.toHaveProperty("productIds");
});
