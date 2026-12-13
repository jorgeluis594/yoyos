import type { ConnectionControls } from "./publication-weeks-screen";
import type { PublicationWeeksJson } from "./publication-weeks-json";

type WeeksPayload = Extract<PublicationWeeksJson, { state: "weeks" }>;
export type WeekRow = WeeksPayload["weeks"][number];

type Kinds = Partial<WeekRow["publications"]["byKind"]>;

/** One week of the founder-approved mock: the Monday, the breakdown and the four numbers. */
export function weekRow(week: string, kinds: Kinds, views: number | null, newChats: number, sales: number, withYear = false): WeekRow {
  const byKind = { live: 0, video: 0, photo: 0, story: 0, status: 0, ...kinds };
  const total = Object.values(byKind).reduce((sum, count) => sum + count, 0);
  return {
    label: { week, withYear },
    publications: { total, byKind },
    views,
    newChats,
    sales,
    salesPerChat: newChats === 0 ? null : Math.floor((200 * sales + newChats) / (2 * newChats)),
  };
}

/** The eight completed weeks of Wednesday 2 dic 2026, oldest first: 5 oct to 23 nov. The week of 9 nov is 5 / 4 600 / 19 / 9 / 47 %. */
export const mockWeeks: readonly WeekRow[] = [
  weekRow("2026-10-05", { video: 1, status: 1 }, 1200, 14, 5),
  weekRow("2026-10-12", { status: 1 }, 800, 5, 1),
  weekRow("2026-10-19", { video: 2, photo: 1, status: 2 }, 3800, 21, 8),
  weekRow("2026-10-26", { video: 3, photo: 2, status: 4 }, 5200, 11, 4),
  weekRow("2026-11-02", { live: 2, video: 2, status: 5 }, 7800, 27, 10),
  weekRow("2026-11-09", { live: 1, video: 1, status: 3 }, 4600, 19, 9),
  weekRow("2026-11-16", { video: 2, photo: 1, status: 6 }, 2400, 8, 3),
  weekRow("2026-11-23", { live: 2, video: 3, status: 4 }, 9100, 31, 12),
];

export const weeksPayload = (overrides: Partial<Omit<WeeksPayload, "state">> = {}): WeeksPayload => ({
  state: "weeks",
  weeks: mockWeeks.slice(),
  viewsShown: true,
  linkNoticeShown: false,
  ...overrides,
});

export const failedPayload: PublicationWeeksJson = { state: "failed" };
export const noPublicationsPayload: PublicationWeeksJson = { state: "no_publications" };
export const noMessagesPayload: PublicationWeeksJson = { state: "no_messages" };
export const notEnoughWeeksPayload: PublicationWeeksJson = { state: "not_enough_weeks", availableFrom: { week: "2026-12-14", withYear: false } };

/** The screen's connection props for a store that has not connected; each test overrides what it exercises. */
export function connectionControls(overrides: Partial<ConnectionControls> = {}): ConnectionControls {
  return { state: { state: "not_connected" }, result: null, onConnect: () => undefined, connecting: false, onDisconnect: () => undefined, disconnecting: false, disconnectOutcome: null, ...overrides };
}
