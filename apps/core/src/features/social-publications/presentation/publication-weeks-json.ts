import { z } from "zod";
import type { PublicationWeeks } from "@core/src/features/social-publications/domain/publication-weeks";

const count = z.number().int().min(0);
const label = z.object({ week: z.iso.date(), withYear: z.boolean() });
const row = z.object({
  label,
  publications: z.object({ total: count, byKind: z.object({ live: count, video: count, photo: count, story: count, status: count }) }),
  views: count.nullable(),
  newChats: count,
  sales: count,
  salesPerChat: count.nullable(),
});

export const publicationWeeksJsonSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("failed") }),
  z.object({ state: z.literal("no_publications") }),
  z.object({ state: z.literal("no_messages") }),
  z.object({ state: z.literal("not_enough_weeks"), availableFrom: label }),
  z.object({ state: z.literal("weeks"), weeks: z.array(row).min(2).max(8), viewsShown: z.boolean(), linkNoticeShown: z.boolean() }),
]);

export type PublicationWeeksJson = z.infer<typeof publicationWeeksJsonSchema>;

/** The domain answer as the loader's JSON: the weeks stay oldest to newest and the screen formats every number and date. The `failed` state never comes from the domain. */
export function toPublicationWeeksJson(weeks: PublicationWeeks): PublicationWeeksJson {
  if (weeks.state !== "weeks") return weeks;
  return { state: "weeks", viewsShown: weeks.viewsShown, linkNoticeShown: weeks.linkNoticeShown, weeks: weeks.weeks.map((week) => ({
    label: { week: week.label.week, withYear: week.label.withYear },
    publications: { total: week.publications.total, byKind: { ...week.publications.byKind } },
    views: week.views, newChats: week.newChats, sales: week.sales, salesPerChat: week.salesPerChat,
  })) };
}
