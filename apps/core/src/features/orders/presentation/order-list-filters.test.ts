import { expect, test } from "vitest";
import type { DispatchDate } from "@shared/dispatch-date";
import { appliedGroups, orderListCriteria, orderListQuery, parseOrderListQuery, withoutGroup } from "@core/src/features/orders/presentation/order-list-filters";

const parse = (query: string) => {
  const result = parseOrderListQuery(new URLSearchParams(query));
  if (!result.success) throw new Error(result.error.message);
  return result.data;
};
const today = "2026-12-11" as DispatchDate;
const lima = (day: string) => new Date(`${day}T05:00:00.000Z`);

test("reads the address with defaults, trimmed search, toggles and options deduplicated in the drawer's order", () => {
  expect(parse("")).toEqual({ page: 1, unpaid: false, undelivered: false, customer: "all" });
  expect(parse("search=%20ana%20&unpaid=1&payment=partial,none,partial&method=store&page=2")).toEqual({
    search: "ana", page: 2, unpaid: true, undelivered: false, customer: "all", payment: ["none", "partial"], method: ["store"] });
  expect(parse("date=range&from=&to=2026-12-01")).toMatchObject({ date: "range", to: "2026-12-01" });
  for (const invalid of ["payment=settled", "payment=", "view=unpaid", "unpaid=true", "date=last7&from=2026-12-01", "date=range&from=2026-12-02&to=2026-12-01", "category=polos", "date=week"])
    expect(parseOrderListQuery(new URLSearchParams(invalid)).success).toBe(invalid === "payment=");
});

test("date presets are whole Lima days relative to the day the list is read", () => {
  const bounds = (query: string) => {
    const criteria = orderListCriteria(parse(query), today);
    return [criteria.createdFrom, criteria.createdBefore];
  };
  expect(bounds("date=today")).toEqual([lima("2026-12-11"), lima("2026-12-12")]);
  expect(bounds("date=yesterday")).toEqual([lima("2026-12-10"), lima("2026-12-11")]);
  expect(bounds("date=last7")).toEqual([lima("2026-12-05"), lima("2026-12-12")]);
  expect(bounds("date=last30")).toEqual([lima("2026-11-12"), lima("2026-12-12")]);
  expect(bounds("date=month")).toEqual([lima("2026-12-01"), lima("2026-12-12")]);
  expect(bounds("date=range&from=2026-12-01&to=2026-12-11")).toEqual([lima("2026-12-01"), lima("2026-12-12")]);
  expect(bounds("date=range&to=2026-12-01")).toEqual([undefined, lima("2026-12-02")]);
  expect(bounds("")).toEqual([undefined, undefined]);
});

test("maps every filter to listing criteria", () => {
  expect(orderListCriteria(parse("search=rosa&unpaid=1&undelivered=1&payment=paid&delivery=pending,shipped&method=home&source=whatsapp,catalog&category=00000000-0000-4000-8000-000000000001&customer=general_public&page=3"), today))
    .toEqual({ page: 3, customer: { kind: "general_public" }, search: "rosa", unpaid: true, undelivered: true, payments: ["paid"], deliveries: ["pending", "shipped"],
      methods: ["home"], sources: ["whatsapp", "catalog"], categoryId: "00000000-0000-4000-8000-000000000001" });
});

test("writes the address back without defaults and removes one applied filter returning to page 1", () => {
  const filters = parse("search=ana&undelivered=1&date=range&from=2026-12-01&method=home,agency&customer=general_public&page=2");
  expect(parse(orderListQuery(filters).toString())).toEqual(filters);
  expect(orderListQuery(parse("")).toString()).toBe("");
  expect(orderListQuery({ ...parse(""), payment: ["paid", "none"] }).toString()).toBe("payment=none%2Cpaid");
  expect(appliedGroups(filters)).toEqual(["date", "method", "customer"]);
  expect(appliedGroups(parse("date=range"))).toEqual([]);
  const withoutDate = withoutGroup(filters, "date");
  expect(withoutDate).toMatchObject({ page: 1, date: undefined, from: undefined, search: "ana", undelivered: true });
  expect(appliedGroups(withoutGroup(withoutDate, "customer"))).toEqual(["method"]);
});

test("the payment to review and the dispatch options survive a round trip through the address and paging", () => {
  const filters = parse("payment=to_review,none&dispatch=today,overdue&page=2");
  expect(filters).toMatchObject({ payment: ["none", "to_review"], dispatch: ["overdue", "today"], page: 2 });
  expect(parse(orderListQuery(filters).toString())).toEqual(filters);
  expect(orderListQuery(filters).toString()).toBe("payment=none%2Cto_review&dispatch=overdue%2Ctoday&page=2");
  expect(appliedGroups(filters)).toEqual(["payment", "dispatch"]);
  expect(withoutGroup(filters, "dispatch")).toMatchObject({ page: 1, payment: ["none", "to_review"], dispatch: undefined });
});

test("Atrasado, Para hoy and both read pending orders through yesterday, of today and through today", () => {
  const criteria = (query: string) => orderListCriteria(parse(query), today);
  expect(criteria("dispatch=overdue")).toMatchObject({ deliveryStatus: "pending", scheduled: { kind: "through", through: "2026-12-10" } });
  expect(criteria("dispatch=today")).toMatchObject({ deliveryStatus: "pending", scheduled: { kind: "between", from: "2026-12-11", through: "2026-12-11" } });
  expect(criteria("dispatch=overdue,today")).toMatchObject({ deliveryStatus: "pending", scheduled: { kind: "through", through: "2026-12-11" } });
  expect(criteria("payment=to_review")).toMatchObject({ payments: ["to_review"] });
  expect(criteria("")).not.toHaveProperty("scheduled");
});

test("an unknown dispatch option is an invalid filter", () => {
  for (const invalid of ["dispatch=tomorrow", "dispatch=overdue,late"])
    expect(parseOrderListQuery(new URLSearchParams(invalid))).toMatchObject({ success: false, error: { code: "INVALID_FILTERS" } });
});
