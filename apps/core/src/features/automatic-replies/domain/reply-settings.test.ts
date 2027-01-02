import { expect, test } from "vitest";
import type { Keyword } from "@shared/reply-keyword";
import { settingsInForce, type PauseMinutes, type ReplySettings } from "@core/src/features/automatic-replies/domain/reply-settings";

const chosen = new Date("2027-01-02T10:00:00.000Z");
const featureOn = new Date("2027-01-03T10:00:00.000Z");
const saved = (over: Partial<ReplySettings>): ReplySettings =>
  ({ mode: "attends", switchedOnAt: chosen, keyword: "bot" as Keyword, pauseMinutes: 45 as PauseMinutes, ...over });

test("nothing saved is «Solo toma el pedido» since the beginning, with the default keyword and pause", () => {
  const expected = { mode: "takes_order", switchedOnAt: null, keyword: null, pauseMinutes: 30 };
  expect(settingsInForce(null, null)).toEqual(expected);
  expect(settingsInForce(null, featureOn)).toEqual(expected);
});

test("a saved «Apagado» stays off and «Solo toma el pedido» as saved", () => {
  for (const since of [null, featureOn]) {
    expect(settingsInForce(saved({ mode: "off", switchedOnAt: null }), since)).toEqual(saved({ mode: "off", switchedOnAt: null }));
    expect(settingsInForce(saved({ mode: "takes_order" }), since)).toEqual(saved({ mode: "takes_order" }));
  }
});

test("«Atiende solo» without the feature is «Solo toma el pedido», and is back with it, from when the feature returned", () => {
  expect(settingsInForce(saved({}), null)).toEqual(saved({ mode: "takes_order" }));
  expect(settingsInForce(saved({}), featureOn)).toEqual(saved({ switchedOnAt: featureOn }));
  expect(settingsInForce(saved({ switchedOnAt: featureOn }), chosen)).toEqual(saved({ switchedOnAt: featureOn }));
});
