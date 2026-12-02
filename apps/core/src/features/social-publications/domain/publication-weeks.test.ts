import { expect, test } from "vitest";
import { wallTimeToInstant } from "@shared/store-time";
import {
  addWeeks, buildPublicationWeeks, parseWeekStart, planWeeks, salesPerChat, weekBoundary, weekStartOf,
  type PublicationFact, type WeekPlan, type WeekStart,
} from "@core/src/features/social-publications/domain/publication-weeks";
import type { SocialFormat } from "@core/src/features/social-publications/domain/social-publication";

const zone = "America/Lima";
const lima = (day: string, time = "00:00") => wallTimeToInstant({ day, time }, zone);
const week = (day: string) => day as WeekStart;
const now = lima("2026-12-02", "10:00"); // Wednesday

const live = { channel: "tiktok", contentType: "live", durationMinutes: null } as unknown as SocialFormat;
const video = { channel: "tiktok", contentType: "video" } as SocialFormat;
const photo = { channel: "tiktok", contentType: "photo" } as SocialFormat;
const status = { channel: "whatsapp", contentType: "story" } as SocialFormat;
const instagramStory = { channel: "instagram", contentType: "story" } as SocialFormat;
const facebookStory = { channel: "facebook", contentType: "story" } as SocialFormat;
const instagramVideo = { channel: "instagram", contentType: "video" } as SocialFormat;

function weeksPlan(plan: WeekPlan) {
  if (plan.state !== "weeks") throw new Error(`expected weeks, got ${plan.state}`);
  return plan;
}

const planOf = (first: string, link: string, at = now) => planWeeks({ now: at, firstPublicationStart: lima(first), firstMessageReceivedAt: lima(link), timeZone: zone });

function fact(startedAt: Date, format: SocialFormat, viewCount: number | null = null): PublicationFact {
  return { startedAt, format, viewCount };
}

test("names the week by its Monday in Lima, so Sunday 23:50 Lima on 8 nov belongs to the week of 2 nov", () => {
  expect(weekStartOf(lima("2026-11-08", "23:50"), zone)).toBe("2026-11-02");
  expect(weekStartOf(lima("2026-11-09", "00:00"), zone)).toBe("2026-11-09");
  expect(weekStartOf(new Date("2026-11-09T04:59:00Z"), zone)).toBe("2026-11-02");
});

test("on Wednesday 2 dic 2026 the newest shown week is the week of 23 nov and the current week is never shown", () => {
  const plan = weeksPlan(planOf("2026-08-03", "2026-08-03"));
  expect(plan.weeks.at(-1)?.week).toBe("2026-11-23");
  expect(plan.weeks.map((label) => label.week)).not.toContain("2026-11-30");
});

test("returns no_publications before no_messages when the store has neither", () => {
  expect(planWeeks({ now, firstPublicationStart: null, firstMessageReceivedAt: null, timeZone: zone })).toEqual({ state: "no_publications" });
  expect(planWeeks({ now, firstPublicationStart: null, firstMessageReceivedAt: lima("2026-09-01"), timeZone: zone })).toEqual({ state: "no_publications" });
});

test("returns no_messages when the store has publications but no stored WhatsApp message", () => {
  expect(planWeeks({ now, firstPublicationStart: lima("2026-09-01"), firstMessageReceivedAt: null, timeZone: zone })).toEqual({ state: "no_messages" });
});

test("starts at the week after the link week when the publications are older", () => {
  const plan = weeksPlan(planOf("2026-09-01", "2026-11-04")); // linked on Wednesday 4 nov
  expect(plan.linkWeek).toBe("2026-11-02");
  expect(plan.weeks[0]?.week).toBe("2026-11-09");
  expect(plan.weeks.map((label) => label.week)).toEqual(["2026-11-09", "2026-11-16", "2026-11-23"]);
});

test("starts at the first publication's week when WhatsApp was linked earlier", () => {
  const plan = weeksPlan(planOf("2026-11-04", "2026-09-01"));
  expect(plan.weeks[0]?.week).toBe("2026-11-02");
});

test("with the first shown week on 30 nov reports numbers available from Monday 14 dic until then", () => {
  const first = planOf("2026-11-30", "2026-09-01");
  expect(first).toEqual({ state: "not_enough_weeks", availableFrom: { week: "2026-12-14", withYear: false } });
  expect(planOf("2026-11-30", "2026-09-01", lima("2026-12-13", "23:59"))).toMatchObject({ state: "not_enough_weeks" });
  const next = planOf("2026-11-30", "2026-09-01", lima("2026-12-14", "00:00"));
  expect(weeksPlan(next).weeks.map((label) => label.week)).toEqual(["2026-11-30", "2026-12-07"]);
});

test("shows only the latest 8 completed weeks of a long history", () => {
  const plan = weeksPlan(planOf("2025-01-06", "2025-01-06"));
  expect(plan.weeks).toHaveLength(8);
  expect(plan.weeks[0]?.week).toBe("2026-10-05");
  expect(plan.weeks[7]?.week).toBe("2026-11-23");
});

test("returns the boundaries of the shown weeks plus the current Monday as instants", () => {
  const plan = weeksPlan(planOf("2026-11-09", "2026-09-01"));
  expect(plan.bounds).toEqual([lima("2026-11-09"), lima("2026-11-16"), lima("2026-11-23"), lima("2026-11-30")]);
  expect(plan.bounds[0]?.toISOString()).toBe("2026-11-09T05:00:00.000Z");
  expect(plan.bounds).toHaveLength(plan.weeks.length + 1);
});

const plan3 = weeksPlan(planOf("2026-11-09", "2026-09-01"));
const zeros = [0, 0, 0];
const build = (facts: readonly PublicationFact[], newChats = zeros, sales = zeros) => {
  const built = buildPublicationWeeks(plan3, { publications: facts, newChats, sales });
  if (built.state !== "weeks") throw new Error("expected weeks");
  return built;
};

test("counts a live, a video and three WhatsApp statuses as 5 with the breakdown live 1, video 1, status 3", () => {
  const monday = lima("2026-11-09", "10:00");
  const built = build([fact(monday, live), fact(monday, video), fact(monday, status), fact(monday, status), fact(monday, status)]);
  expect(built.weeks[0]?.publications).toEqual({ total: 5, byKind: { live: 1, video: 1, photo: 0, story: 0, status: 3 } });
});

test("separates Instagram and Facebook stories from WhatsApp statuses in the breakdown", () => {
  const monday = lima("2026-11-09", "10:00");
  const built = build([fact(monday, instagramStory), fact(monday, facebookStory), fact(monday, status)]);
  expect(built.weeks[0]?.publications.byKind).toEqual({ live: 0, video: 0, photo: 0, story: 2, status: 1 });
});

test("places a publication started at a boundary instant in the week that starts there", () => {
  const built = build([fact(lima("2026-11-16"), video), fact(new Date(lima("2026-11-16").getTime() - 1), video)]);
  expect(built.weeks.map((row) => row.publications.total)).toEqual([1, 1, 0]);
});

test("sums only TikTok video and photo views, ignoring lives and other networks", () => {
  const at = lima("2026-11-10", "09:00");
  const built = build([fact(at, video, 1000), fact(at, photo, 300), fact(at, live, 5000), fact(at, status, 700), fact(at, instagramVideo, 900)]);
  expect(built.weeks[0]?.views).toBe(1300);
});

test("leaves views null for a week whose publications have no views and hides the series when no shown week has views", () => {
  const some = build([fact(lima("2026-11-10"), video, 0), fact(lima("2026-11-17"), video, null)]);
  expect(some.weeks.map((row) => row.views)).toEqual([0, null, null]);
  expect(some.viewsShown).toBe(true);
  const none = build([fact(lima("2026-11-10"), video, null), fact(lima("2026-11-17"), live, 40)]);
  expect(none.weeks.map((row) => row.views)).toEqual([null, null, null]);
  expect(none.viewsShown).toBe(false);
});

test("rounds sales per chat half up: 9 sales over 19 new chats is 47", () => {
  expect(salesPerChat(9, 19)).toBe(47);
  expect(salesPerChat(1, 8)).toBe(13); // 12.5
  expect(salesPerChat(0, 5)).toBe(0);
});

test("reports 150 for 12 sales over 8 new chats and null for 3 sales over 0 new chats", () => {
  const built = build([], [8, 0, 19], [12, 3, 9]);
  expect(built.weeks.map((row) => row.salesPerChat)).toEqual([150, null, 47]);
  expect(built.weeks.map((row) => row.newChats)).toEqual([8, 0, 19]);
  expect(built.weeks.map((row) => row.sales)).toEqual([12, 3, 9]);
});

test("shows the link notice while the oldest shown week is within 4 weeks after the link week and not afterwards", () => {
  const notice = (link: string) => {
    const plan = weeksPlan(planOf("2026-01-05", link));
    const built = buildPublicationWeeks(plan, { publications: [], newChats: plan.weeks.map(() => 0), sales: plan.weeks.map(() => 0) });
    return built.state === "weeks" && built.linkNoticeShown;
  };
  expect(notice("2026-10-05")).toBe(true);  // link week 5 oct → oldest shown 12 oct
  expect(notice("2026-09-07")).toBe(true);  // link week 7 sep → shown from 5 oct, which is exactly 4 weeks after
  expect(notice("2026-09-06")).toBe(false); // link week 31 aug → 5 oct is 5 weeks after
  expect(notice("2026-02-02")).toBe(false);
});

test("marks the week of 28 dic 2026 with its year when now is in 2027 and the week of 4 ene 2027 without it", () => {
  const plan = weeksPlan(planOf("2026-12-21", "2026-09-01", lima("2027-01-20", "10:00")));
  const labels = Object.fromEntries(plan.weeks.map((label) => [label.week, label.withYear]));
  expect(labels["2026-12-28"]).toBe(true);
  expect(labels["2027-01-04"]).toBe(false);
});

test("ignores publications outside the boundaries", () => {
  const built = build([fact(new Date(plan3.bounds[0]!.getTime() - 1), video), fact(plan3.bounds[3]!, video), fact(lima("2026-12-01"), video)]);
  expect(built.weeks.map((row) => row.publications.total)).toEqual([0, 0, 0]);
});

test("a week with no publication counts 0 with every kind at 0", () => {
  const built = build([]);
  expect(built.weeks[1]?.publications).toEqual({ total: 0, byKind: { live: 0, video: 0, photo: 0, story: 0, status: 0 } });
  expect(built.weeks[1]?.views).toBeNull();
});

test("only a Monday that is a real calendar day is a week start", () => {
  expect(parseWeekStart("2026-11-23")).toEqual({ success: true, data: "2026-11-23" });
  expect(parseWeekStart("2026-11-24").success).toBe(false);
  expect(parseWeekStart("2026-02-30").success).toBe(false);
  expect(parseWeekStart("nope").success).toBe(false);
});

test("moves weeks and turns a week into its Monday midnight instant", () => {
  expect(addWeeks(week("2026-12-28"), 1)).toBe("2027-01-04");
  expect(addWeeks(week("2026-11-09"), -2)).toBe("2026-10-26");
  expect(weekBoundary(week("2026-11-16"), zone).toISOString()).toBe("2026-11-16T05:00:00.000Z");
});
