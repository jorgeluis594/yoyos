import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { DispatchDate } from "@shared/dispatch-date";
import { addDays, salesMidnightUtc, nextCalendarDay } from "@shared/orders-date";
import { orderListDatePresets, orderListDeliveryOptions, orderListDispatchOptions, orderListFiltersSchema, orderListMethodOptions, orderListPaymentOptions, orderListSourceOptions,
  type OrderListFilters } from "@shared/contracts/orders";
import type { AggregateCriteria } from "@core/src/features/orders/application/list-order-aggregates";

/** The drawer's filters, in the order the drawer and the applied labels show them. */
export const drawerGroups = ["date", "branch", "payment", "delivery", "dispatch", "method", "source", "category", "customer"] as const;
export type DrawerGroup = (typeof drawerGroups)[number];

/** Values come back in the drawer's order, so the same selection always gives the same address and label. */
const options = <T extends string>(values: readonly [T, ...T[]]) => z.string().transform((value) => value.split(","))
  .pipe(z.array(z.enum(values)).min(1)).transform((picked) => values.filter((value) => picked.includes(value)));
const querySchema = z.strictObject({
  search: z.string().max(120).optional(),
  page: z.coerce.number().int().positive().safe().default(1),
  unpaid: z.literal("1").optional(), undelivered: z.literal("1").optional(),
  date: z.enum(orderListDatePresets).optional(), from: z.iso.date().optional(), to: z.iso.date().optional(),
  payment: options(orderListPaymentOptions).optional(), delivery: options(orderListDeliveryOptions).optional(),
  dispatch: options(orderListDispatchOptions).optional(),
  method: options(orderListMethodOptions).optional(), source: options(orderListSourceOptions).optional(),
  category: z.uuid().optional(), branch: z.string().transform((value) => value.split(",")).pipe(z.array(z.uuid()).min(1)).optional(), customer: z.enum(["all", "general_public"]).default("all"),
}).refine((query) => query.date === "range" || (!query.from && !query.to), { message: "Dates belong to a range", path: ["from"] })
  .refine((query) => !query.from || !query.to || query.from <= query.to, { message: "Invalid date interval", path: ["to"] });

/** Reads the list's address; an empty value counts as absent, any unknown key or value is invalid. */
export function parseOrderListQuery(params: URLSearchParams): Result<OrderListFilters> {
  const raw = Object.fromEntries([...params].filter(([, value]) => value !== ""));
  const parsed = querySchema.safeParse(raw);
  if (!parsed.success) return err({ code: "INVALID_FILTERS", message: "Invalid list filters" });
  const { unpaid, undelivered, search, ...rest } = parsed.data;
  const trimmed = search?.trim();
  return ok(orderListFiltersSchema.parse({ ...rest, ...(trimmed ? { search: trimmed } : {}), unpaid: unpaid === "1", undelivered: undelivered === "1" }));
}

export const emptyDrawerFilters = { date: undefined, from: undefined, to: undefined, payment: undefined, delivery: undefined, dispatch: undefined, method: undefined,
  source: undefined, category: undefined, branch: undefined, customer: "all" } as const satisfies Partial<OrderListFilters>;

const drawerOptions = { payment: orderListPaymentOptions, delivery: orderListDeliveryOptions, dispatch: orderListDispatchOptions, method: orderListMethodOptions, source: orderListSourceOptions } as const;
const inDrawerOrder = (key: keyof typeof drawerOptions, picked: readonly string[]) => (drawerOptions[key] as readonly string[]).filter((value) => picked.includes(value));

/** The address of the list for these filters, without the defaults. */
export function orderListQuery(filters: OrderListFilters): URLSearchParams {
  const query = new URLSearchParams();
  if (filters.search) query.set("search", filters.search);
  if (filters.unpaid) query.set("unpaid", "1");
  if (filters.undelivered) query.set("undelivered", "1");
  if (filters.date) query.set("date", filters.date);
  if (filters.date === "range" && filters.from) query.set("from", filters.from);
  if (filters.date === "range" && filters.to) query.set("to", filters.to);
  for (const key of ["payment", "delivery", "dispatch", "method", "source"] as const) {
    const values = filters[key];
    if (values?.length) query.set(key, inDrawerOrder(key, values).join(","));
  }
  if (filters.category) query.set("category", filters.category);
  if (filters.branch?.length) query.set("branch", filters.branch.join(","));
  if (filters.customer !== "all") query.set("customer", filters.customer);
  if (filters.page > 1) query.set("page", String(filters.page));
  return query;
}

/** The drawer filters in use, one per applied label. A range without dates is not in use. */
export function appliedGroups(filters: OrderListFilters): DrawerGroup[] {
  return drawerGroups.filter((group) => {
    if (group === "date") return filters.date !== undefined && (filters.date !== "range" || !!filters.from || !!filters.to);
    if (group === "customer") return filters.customer !== "all";
    return filters[group] !== undefined;
  });
}

/** The filters without one drawer filter, back on page 1. */
export function withoutGroup(filters: OrderListFilters, group: DrawerGroup): OrderListFilters {
  if (group === "date") return { ...filters, page: 1, date: undefined, from: undefined, to: undefined };
  if (group === "customer") return { ...filters, page: 1, customer: "all" };
  return { ...filters, page: 1, [group]: undefined };
}

/** First sales day and the day after the last one of a date filter, relative to `today` (a sales calendar day). */
export function dateBounds(filters: Pick<OrderListFilters, "date" | "from" | "to">, today: DispatchDate): { from?: string; before?: string } {
  const tomorrow = nextCalendarDay(today);
  switch (filters.date) {
    case "today": return { from: today, before: tomorrow };
    case "yesterday": return { from: addDays(today, -1), before: today };
    case "last7": return { from: addDays(today, -6), before: tomorrow };
    case "last30": return { from: addDays(today, -29), before: tomorrow };
    case "month": return { from: `${today.slice(0, 7)}-01`, before: tomorrow };
    case "range": return { ...(filters.from ? { from: filters.from } : {}), ...(filters.to ? { before: nextCalendarDay(filters.to) } : {}) };
    default: return {};
  }
}

/** Atrasado is scheduled before today and Para hoy today; only pending orders, which leaves cancelled ones out. */
function dispatchCriteria(picked: NonNullable<OrderListFilters["dispatch"]>, today: DispatchDate): Pick<AggregateCriteria, "scheduled" | "deliveryStatus"> {
  const overdue = picked.includes("overdue");
  if (overdue && picked.includes("today")) return { deliveryStatus: "pending", scheduled: { kind: "through", through: today } };
  return { deliveryStatus: "pending", scheduled: overdue ? { kind: "through", through: addDays(today, -1) } : { kind: "between", from: today, through: today } };
}

/** The listing criteria of the filters; `today` is the sales calendar day the list is read. */
export function orderListCriteria(filters: OrderListFilters, today: DispatchDate): AggregateCriteria {
  const { from, before } = dateBounds(filters, today);
  return { page: filters.page, customer: { kind: filters.customer },
    ...(filters.search ? { search: filters.search } : {}),
    ...(filters.unpaid ? { unpaid: true as const } : {}), ...(filters.undelivered ? { undelivered: true as const } : {}),
    ...(from ? { createdFrom: new Date(salesMidnightUtc(from)) } : {}), ...(before ? { createdBefore: new Date(salesMidnightUtc(before)) } : {}),
    ...(filters.payment ? { payments: filters.payment } : {}), ...(filters.delivery ? { deliveries: filters.delivery } : {}),
    ...(filters.dispatch ? dispatchCriteria(filters.dispatch, today) : {}),
    ...(filters.method ? { methods: filters.method } : {}), ...(filters.source ? { sources: filters.source } : {}),
    ...(filters.category ? { categoryId: filters.category } : {}),
    ...(filters.branch ? { branchIds: filters.branch } : {}) };
}

const allSales = { page: 1, unpaid: false, undelivered: false, customer: "all" } as const satisfies OrderListFilters;

/** The lists behind the pending figures of Inicio: the same filters give the criteria of each counter and the address of its link. */
export const pendingOrderFilters = {
  payments_to_review: { ...allSales, payment: ["to_review"] },
  to_dispatch: { ...allSales, dispatch: ["overdue", "today"] },
  overdue: { ...allSales, dispatch: ["overdue"] },
  receivable: { ...allSales, unpaid: true },
} satisfies Record<string, OrderListFilters>;
