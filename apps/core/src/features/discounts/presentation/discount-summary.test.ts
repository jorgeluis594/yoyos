import { createInstance } from "i18next";
import { expect, test } from "vitest";
import resources from "@core/app/locales";
import { freeDeliverySummary, promotionSummary, type SummaryDates } from "@core/src/features/discounts/presentation/discount-summary";
import { summaryDatesText } from "@core/src/features/discounts/presentation/discount-summary-card";
import type { FreeDeliveryDraft, PromotionDraft } from "@core/src/features/discounts/presentation/discount-model";

const i18n = createInstance();
await i18n.init({ lng: "es", resources });

const empty: PromotionDraft = { name: "", kind: "percent", value: "", products: [], missingIds: [], startsOn: "2027-01-01", endsOn: "" };
const delivery: FreeDeliveryDraft = { name: "Envío", minimum: "150", zones: "all", zoneIds: [], startsOn: "2026-12-15", endsOn: "" };

test("the summary shows only complete lines, and clearing the percentage removes its line", () => {
  expect(promotionSummary({ ...empty, name: "  Live  " }, "PEN")).toEqual({ name: "Live", value: null, reach: null, dates: null });
  const complete: PromotionDraft = { ...empty, name: "Live", value: "20", missingIds: ["a", "b", "c"], endsOn: "2027-01-05" };
  expect(promotionSummary(complete, "PEN")).toMatchObject({ value: { kind: "reduction", value: { kind: "percent", percent: 20 } },
    reach: { kind: "products", count: 3 }, dates: { kind: "range", start: "2027-01-01", end: "2027-01-05" } });
  expect(promotionSummary({ ...complete, value: "" }, "PEN").value).toBeNull();
  expect(freeDeliverySummary({ ...delivery, minimum: "0", zones: "some" }, "PEN")).toMatchObject({ value: null, reach: null });
});

test.each<[string, string, string]>([
  ["2027-01-05", "2027-01-05", "Solo el 5 de enero|Só em 5 de janeiro"],
  ["2027-01-01", "2027-01-05", "Del 1 al 5 de enero|De 1 a 5 de janeiro"],
  ["2027-02-15", "2027-03-01", "Del 15 de febrero al 1 de marzo|De 15 de fevereiro a 1 de março"],
  ["2026-12-20", "2027-01-05", "Del 20 de diciembre de 2026 al 5 de enero de 2027|De 20 de dezembro de 2026 a 5 de janeiro de 2027"],
])("writes the dates of one day, one month, two months and two years in Spanish and Portuguese (%s to %s)", (startsOn, endsOn, expected) => {
  const dates = promotionSummary({ ...empty, startsOn, endsOn }, "PEN").dates as SummaryDates;
  const [es, pt] = expected.split("|");
  expect(summaryDatesText(dates, "es", i18n.getFixedT("es"))).toBe(es);
  expect(summaryDatesText(dates, "pt", i18n.getFixedT("pt"))).toBe(pt);
});

test("a promotion without an end has no dates line and a free delivery says it has no end", () => {
  expect(promotionSummary(empty, "PEN").dates).toBeNull();
  const dates = freeDeliverySummary(delivery, "PEN").dates as SummaryDates;
  expect(summaryDatesText(dates, "es", i18n.getFixedT("es"))).toBe("Desde el 15 de diciembre, sin fecha de fin");
  expect(summaryDatesText(dates, "pt", i18n.getFixedT("pt"))).toBe("Desde 15 de dezembro, sem data de término");
  expect(freeDeliverySummary({ ...delivery, endsOn: "2026-12-14" }, "PEN").dates).toBeNull();
});
