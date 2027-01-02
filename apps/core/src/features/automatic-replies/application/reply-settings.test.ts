import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import type { CatalogSubdomain } from "@shared/catalog-subdomain";
import { changeReplySettings, getReplySettings, type ReplySettingsDependencies } from "@core/src/features/automatic-replies/application/reply-settings";
import type { Keyword } from "@shared/reply-keyword";
import { isStopped } from "@core/src/features/automatic-replies/domain/taking/taking-state";
import type { PauseMinutes, ReplySettings } from "@core/src/features/automatic-replies/domain/reply-settings";

const access = { companyId: "company" as CompanyId, userId: "user" as UserId };
const now = new Date("2026-12-30T10:00:00.000Z");
const earlier = new Date("2026-12-29T10:00:00.000Z");

function business(input: { connected?: boolean; hadNumber?: boolean; feature?: boolean; subdomain?: string | null; settings?: Partial<ReplySettings> } = {}) {
  const never: ReplySettings = { mode: "takes_order", switchedOnAt: null, keyword: null, pauseMinutes: 30 as PauseMinutes };
  const state = { settings: input.settings ? { ...never, ...input.settings } : null as ReplySettings | null, woken: [] as Date[] };
  const save = async (change: Partial<ReplySettings>) => { state.settings = { ...(state.settings ?? never), ...change }; return ok(null); };
  const deps: ReplySettingsDependencies = {
    findSettings: async () => ok(state.settings),
    saveMode: (mode, switchedOnAt, keyword) => save({ mode, switchedOnAt, ...(keyword === undefined ? {} : { keyword }) }),
    saveKeyword: (keyword) => save({ keyword }),
    savePause: (pauseMinutes) => save({ pauseMinutes }),
    connectionState: async () => ok(input.connected ? "connected" : "not_connected"),
    hadNumber: async () => ok(input.hadNumber ?? false),
    findAttendsSince: async () => ok(input.feature ?? true ? earlier : null),
    findStoreSubdomain: async () => ok((input.subdomain ?? null) as CatalogSubdomain | null),
    wakeTurns: async (at) => { state.woken.push(at); return ok(null); },
    clock: () => now,
  };
  return { state, deps };
}

const attends = { kind: "mode", mode: "attends" } as const;
const takesOrder = { kind: "mode", mode: "takes_order", keyword: "asistente" } as const;
const off = { kind: "mode", mode: "off" } as const;
const notConnected = { takes_order: "not_connected", attends: "not_connected" } as const;

test("a business that never saved takes the order, with a pause of 30 minutes and no keyword", async () => {
  expect(await getReplySettings(access, business().deps)).toEqual(ok({ mode: "takes_order", modes: notConnected, keyword: null, pauseMinutes: 30 }));
});

test("a number that was connected before reads as disconnected", async () => {
  expect(await getReplySettings(access, business({ hadNumber: true }).deps))
    .toMatchObject({ success: true, data: { modes: { takes_order: "disconnected", attends: "disconnected" } } });
});

test("without the feature «Atiende solo» is not offered, and a saved one reads as «Solo toma el pedido»", async () => {
  const without = business({ connected: true, feature: false, settings: { mode: "attends", switchedOnAt: earlier } });
  expect(await getReplySettings(access, without.deps))
    .toEqual(ok({ mode: "takes_order", modes: { takes_order: "available" }, keyword: null, pauseMinutes: 30 }));
});

test("without the feature choosing «Atiende solo» is refused and nothing is saved", async () => {
  const without = business({ connected: true, subdomain: "kira", feature: false });
  expect(await changeReplySettings(attends, access, without.deps)).toMatchObject({ success: false, error: { code: "FEATURE_OFF" } });
  expect(without.state.settings).toBeNull();
});

test("saving only the keyword or the pause with nothing saved keeps «Solo toma el pedido»", async () => {
  for (const change of [{ kind: "keyword", keyword: "bot" }, { kind: "pause", minutes: 10 }] as const) {
    const fresh = business();
    expect(await changeReplySettings(change, access, fresh.deps)).toMatchObject({ success: true, data: { mode: "takes_order" } });
    expect(fresh.state.settings).toMatchObject({ mode: "takes_order", switchedOnAt: null });
    // A taking opened while nothing was saved goes on.
    expect(isStopped({ handedOverAt: earlier }, fresh.state.settings)).toBe(false);
  }
});

test("«Atiende solo» is refused without a connection and then without a store link", async () => {
  const disconnected = business();
  expect(await changeReplySettings(attends, access, disconnected.deps)).toMatchObject({ success: false, error: { code: "REPLY_CONNECTION_REQUIRED" } });
  const linkless = business({ connected: true });
  expect(await changeReplySettings(attends, access, linkless.deps)).toMatchObject({ success: false, error: { code: "SUBDOMAIN_REQUIRED" } });
  expect([disconnected.state.settings, linkless.state.settings]).toEqual([null, null]);

  const ready = business({ connected: true, subdomain: "kira" });
  expect(await changeReplySettings(attends, access, ready.deps)).toMatchObject({ success: true, data: { mode: "attends" } });
  expect([ready.state.settings?.switchedOnAt, ready.state.woken]).toEqual([now, []]);
});

test("«Solo toma el pedido» needs the connection and no store link, and closes what waits", async () => {
  expect(await changeReplySettings(takesOrder, access, business().deps)).toMatchObject({ success: false, error: { code: "REPLY_CONNECTION_REQUIRED" } });
  const linkless = business({ connected: true, settings: { mode: "attends", switchedOnAt: earlier } });
  expect(await changeReplySettings(takesOrder, access, linkless.deps)).toEqual(ok({ mode: "takes_order",
    modes: { takes_order: "available", attends: "store_link_required" }, keyword: "asistente", pauseMinutes: 30 }));
  expect([linkless.state.settings?.switchedOnAt, linkless.state.woken]).toEqual([now, [now]]);
});

test("choosing the option in force keeps the time and the keyword", async () => {
  const ready = business({ connected: true, settings: { mode: "takes_order", switchedOnAt: earlier, keyword: "bot" as Keyword } });
  expect((await changeReplySettings(takesOrder, access, ready.deps)).success).toBe(true);
  expect(ready.state.settings).toMatchObject({ switchedOnAt: earlier, keyword: "bot" });
});

test("«Apagado» is always accepted and keeps the keyword", async () => {
  const lost = business({ settings: { mode: "takes_order", switchedOnAt: earlier, keyword: "bot" as Keyword, pauseMinutes: 45 as PauseMinutes } });
  expect(await changeReplySettings(off, access, lost.deps)).toEqual(ok({ mode: "off", modes: notConnected, keyword: "bot", pauseMinutes: 45 }));
  expect([lost.state.settings?.switchedOnAt, lost.state.woken]).toEqual([null, [now]]);
});

test("an invalid keyword changes nothing, and a valid one is saved without waking anything", async () => {
  for (const change of [{ ...takesOrder, keyword: "mi asistente" }, { kind: "keyword", keyword: "" }] as const) {
    const refused = business({ connected: true });
    expect(await changeReplySettings(change, access, refused.deps)).toMatchObject({ success: false, error: { code: "INVALID_KEYWORD" } });
    expect(refused.state.settings).toBeNull();
  }
  const saved = business();
  expect(await changeReplySettings({ kind: "keyword", keyword: " bot " }, access, saved.deps)).toMatchObject({ success: true, data: { keyword: "bot" } });
  expect(saved.state.woken).toEqual([]);
});

test("a pause accepts 1 to 1440 whole minutes", async () => {
  for (const minutes of [1, 1440]) expect(await changeReplySettings({ kind: "pause", minutes }, access, business().deps)).toMatchObject({ success: true, data: { pauseMinutes: minutes } });
  for (const minutes of [0, 1.5, 1441]) {
    const refused = business();
    expect(await changeReplySettings({ kind: "pause", minutes }, access, refused.deps)).toMatchObject({ success: false, error: { code: "INVALID_PAUSE" } });
    expect([refused.state.settings, refused.state.woken]).toEqual([null, []]);
  }
});

test("without the feature, choosing «Solo toma el pedido» over a saved «Atiende solo» saves the keyword and keeps the mode", async () => {
  const saved = business({ connected: true, feature: false, settings: { mode: "attends", switchedOnAt: earlier, keyword: "bot" as Keyword } });
  expect(await changeReplySettings(takesOrder, access, saved.deps)).toMatchObject({ success: true, data: { mode: "takes_order", keyword: "asistente" } });
  expect(saved.state.settings).toMatchObject({ mode: "attends", switchedOnAt: earlier, keyword: "asistente" });
  expect(saved.state.woken).toEqual([]);
});
