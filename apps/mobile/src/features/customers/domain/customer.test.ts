import { answeredSearchState, formatPhone, parseSearchText, typedSearchState } from "@mobile/features/customers/domain/customer";

const carla = { id: "00000000-0000-4000-8000-000000000011", name: "Carla", phone: "+51977909427", document: null, lastBilling: null };

test("search text is idle, too short, a query without spaces, or unmatchable", () => {
  expect(parseSearchText("  ")).toEqual({ kind: "idle" });
  expect(parseSearchText("45")).toEqual({ kind: "too_short" });
  expect(parseSearchText("+5")).toEqual({ kind: "too_short" });
  expect(parseSearchText("977 909")).toEqual({ kind: "query", q: "977909" });
  expect(parseSearchText("+51 977")).toEqual({ kind: "query", q: "+51977" });
  expect(parseSearchText("45-67")).toEqual({ kind: "unmatchable" });
});

test("typing keeps the previous results visible while searching", () => {
  const shown = answeredSearchState("4567", { customers: [carla], truncated: false, hasCustomers: true });
  expect(typedSearchState("45678", shown)).toEqual({ kind: "searching", previous: [carla] });
  expect(typedSearchState("45", shown)).toEqual({ kind: "too_short" });
});

test("an answer is results, no match, or a business without customers", () => {
  expect(answeredSearchState("4567", { customers: [], truncated: false, hasCustomers: true })).toEqual({ kind: "empty", text: "4567" });
  expect(answeredSearchState("4567", { customers: [], truncated: false, hasCustomers: false })).toEqual({ kind: "no_customers" });
});

test("phones read with the country code and groups of three", () => {
  expect(formatPhone("+51977909427")).toBe("+51 977 909 427");
  expect(formatPhone("999")).toBe("999");
});
