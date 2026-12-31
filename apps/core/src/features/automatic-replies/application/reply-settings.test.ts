import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import type { CatalogSubdomain } from "@shared/catalog-subdomain";
import { changeReplySettings, getReplySettings, type ReplySettingsDependencies } from "@core/src/features/automatic-replies/application/reply-settings";
import type { PauseMinutes, ReplySettings } from "@core/src/features/automatic-replies/domain/reply-settings";

const access = { companyId: "company" as CompanyId, userId: "user" as UserId };
const now = new Date("2026-12-30T10:00:00.000Z");
const earlier = new Date("2026-12-29T10:00:00.000Z");

function business(input: { connected?: boolean; subdomain?: string | null; settings?: ReplySettings | null } = {}) {
  const state = { settings: input.settings ?? null, woken: [] as Date[] };
  const current = () => state.settings ?? { switchedOnAt: null, pauseMinutes: 30 as PauseMinutes };
  const deps: ReplySettingsDependencies = {
    findSettings: async () => ok(state.settings),
    saveSwitch: async (switchedOnAt) => { state.settings = { ...current(), switchedOnAt }; return ok(null); },
    savePause: async (pauseMinutes) => { state.settings = { ...current(), pauseMinutes }; return ok(null); },
    connectionState: async () => ok(input.connected ? "connected" : "not_connected"),
    findStoreSubdomain: async () => ok((input.subdomain ?? null) as CatalogSubdomain | null),
    wakeTurns: async (at) => { state.woken.push(at); return ok(null); },
    clock: () => now,
  };
  return { state, deps };
}

test("a business that never saved is off with a pause of 30 minutes", async () => {
  expect(await getReplySettings(access, business().deps)).toEqual(ok({ on: false, availability: "not_connected", pauseMinutes: 30 }));
});

test("switching on is refused without a connection and then without a store link", async () => {
  const disconnected = business();
  expect(await changeReplySettings({ kind: "switch", on: true }, access, disconnected.deps)).toMatchObject({ success: false, error: { code: "REPLY_CONNECTION_REQUIRED" } });
  const linkless = business({ connected: true });
  expect(await changeReplySettings({ kind: "switch", on: true }, access, linkless.deps)).toMatchObject({ success: false, error: { code: "SUBDOMAIN_REQUIRED" } });
  expect([disconnected.state.settings, linkless.state.settings]).toEqual([null, null]);

  const ready = business({ connected: true, subdomain: "kira" });
  expect(await changeReplySettings({ kind: "switch", on: true }, access, ready.deps)).toEqual(ok({ on: true, availability: "available", pauseMinutes: 30 }));
  expect(ready.state.settings?.switchedOnAt).toEqual(now);
});

test("switching on what is already on keeps the time it was switched on", async () => {
  const ready = business({ connected: true, subdomain: "kira", settings: { switchedOnAt: earlier, pauseMinutes: 30 as PauseMinutes } });
  expect((await changeReplySettings({ kind: "switch", on: true }, access, ready.deps)).success).toBe(true);
  expect(ready.state.settings?.switchedOnAt).toEqual(earlier);
});

test("switching off always works", async () => {
  const lost = business({ settings: { switchedOnAt: earlier, pauseMinutes: 45 as PauseMinutes } });
  expect(await changeReplySettings({ kind: "switch", on: false }, access, lost.deps)).toEqual(ok({ on: false, availability: "not_connected", pauseMinutes: 45 }));
  expect(lost.state.woken).toEqual([now]);
});

test("a pause accepts 1 to 1440 whole minutes", async () => {
  for (const minutes of [1, 1440]) expect(await changeReplySettings({ kind: "pause", minutes }, access, business().deps)).toMatchObject({ success: true, data: { pauseMinutes: minutes } });
  for (const minutes of [0, 1.5, 1441]) {
    const refused = business();
    expect(await changeReplySettings({ kind: "pause", minutes }, access, refused.deps)).toMatchObject({ success: false, error: { code: "INVALID_PAUSE" } });
    expect([refused.state.settings, refused.state.woken]).toEqual([null, []]);
  }
});
