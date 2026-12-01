import type { LoaderFunctionArgs } from "react-router";
import type { SocialPublicationDetail, SocialPublicationSummary } from "@core/src/features/social-publications/domain/social-publication";

export const companyId = "00000000-0000-4000-8000-0000000000c1";
export const userId = "00000000-0000-4000-8000-0000000000a1";
export const access = { companyId, userId };
export const publicationId = "00000000-0000-4000-8000-000000000001";

export const context = { get: () => ({ company: { country: "PE", id: companyId }, user: { id: userId } }) } as unknown as LoaderFunctionArgs["context"];
export const loaderArgs = (url: string, params: Record<string, string> = {}) => ({ request: new Request(url), context, params }) as LoaderFunctionArgs;

const noMetrics = { viewCount: null, saveCount: null, shareCount: null } as never;

/** A TikTok live that began at 20:00 Lima on 2026-11-30. */
export const summary = (overrides: Partial<SocialPublicationSummary> = {}): SocialPublicationSummary => ({
  id: publicationId as never, format: { channel: "tiktok", contentType: "live", durationMinutes: 120 as never },
  startedAt: new Date("2026-12-01T01:00:00.000Z"), metrics: noMetrics, shownProducts: { count: 0, firstNames: [] }, ...overrides,
});

export const detail = (overrides: Partial<SocialPublicationDetail> = {}): SocialPublicationDetail => ({
  id: publicationId as never, format: { channel: "tiktok", contentType: "live", durationMinutes: 120 as never },
  startedAt: new Date("2026-12-01T01:00:00.000Z"), metrics: noMetrics, products: [],
  createdAt: new Date("2026-12-01T14:00:00.000Z"), updatedAt: new Date("2026-12-01T14:00:00.000Z"), ...overrides,
});

export const publicationFields = {
  channel: "tiktok", contentType: "live", startedOn: "2026-11-30", startedTime: "20:00", durationMinutes: 120,
  viewCount: null, saveCount: null, shareCount: null, productIds: [],
} as const;

export const formWith = (fields: Record<string, string>) => { const form = new FormData(); for (const [key, value] of Object.entries(fields)) form.set(key, value); return form; };
export const postOf = (url: string, fields: Record<string, string>) => new Request(url, { method: "POST", body: formWith(fields) });
