import { z } from "zod";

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
