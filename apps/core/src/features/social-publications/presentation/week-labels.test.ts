import { createInstance } from "i18next";
import { expect, test } from "vitest";
import resources from "@core/app/locales";
import { formatAvailableFrom, formatBreakdown, formatCount, formatPercent, formatShortWeek, formatWeekTitle } from "./week-labels";

async function translator(lng: "es" | "pt") {
  const i18n = createInstance();
  await i18n.init({ lng, resources, interpolation: { escapeValue: false } });
  return i18n.t.bind(i18n);
}
const plain = (text: string) => text.replaceAll(" ", " ");

test("labels a week as Semana del 28 dic 2026 when withYear and Semana del 4 ene otherwise", async () => {
  const t = await translator("es");
  expect(formatWeekTitle({ week: "2026-12-28", withYear: true }, t, "es")).toBe("Semana del 28 dic 2026");
  expect(formatWeekTitle({ week: "2027-01-04", withYear: false }, t, "es")).toBe("Semana del 4 ene");
  expect(formatShortWeek({ week: "2026-10-05", withYear: false }, "es")).toBe("5 oct");
  expect(formatAvailableFrom({ week: "2026-12-14", withYear: false }, "es")).toBe("lunes 14 dic");
});

test("labels the weeks in Portuguese", async () => {
  const t = await translator("pt");
  expect(formatWeekTitle({ week: "2026-09-28", withYear: false }, t, "pt")).toBe("Semana de 28 set");
  expect(formatAvailableFrom({ week: "2026-12-14", withYear: false }, "pt")).toBe("segunda-feira 14 dez");
});

test("formats the breakdown in order with singular and plural: 2 lives · 3 videos · 4 estados", async () => {
  const t = await translator("es");
  expect(formatBreakdown({ live: 2, video: 3, photo: 0, story: 0, status: 4 }, t)).toBe("2 lives · 3 videos · 4 estados");
  expect(formatBreakdown({ live: 1, video: 1, photo: 1, story: 1, status: 1 }, t)).toBe("1 live · 1 video · 1 foto · 1 historia · 1 estado");
  expect(formatBreakdown({ live: 0, video: 0, photo: 0, story: 0, status: 0 }, t)).toBe("");
});

test("formats counts and percentages with the language's separators", () => {
  expect(plain(formatCount(4600, "es"))).toBe("4 600");
  expect(plain(formatCount(12, "es"))).toBe("12");
  expect(plain(formatCount(1234567, "es"))).toBe("1 234 567");
  expect(formatCount(4600, "pt")).toBe("4.600");
  expect(plain(formatPercent(47, "es"))).toBe("47 %");
  expect(formatPercent(47, "pt")).toBe("47%");
});
