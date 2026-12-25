import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { DispatchDate } from "@shared/dispatch-date";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { CompanyId } from "@core/src/features/orders/domain/order";

export type ScheduledDispatchFilter =
  | Readonly<{ kind: "all" }>
  | Readonly<{ kind: "unscheduled" }>
  | Readonly<{ kind: "from"; from: DispatchDate }>
  | Readonly<{ kind: "through"; through: DispatchDate }>
  | Readonly<{ kind: "between"; from: DispatchDate; through: DispatchDate }>;

/** Normalizes the scheduled-date query params; "unscheduled" excludes any range and bounds must be ordered (ISO dates compare lexically). */
export function parseScheduledDispatchFilter(query: Readonly<{ scheduledFrom?: DispatchDate; scheduledThrough?: DispatchDate; unscheduled?: "true" }>): Result<ScheduledDispatchFilter> {
  const { scheduledFrom: from, scheduledThrough: through, unscheduled } = query;
  if (unscheduled) return from || through ? err({ message: "Unscheduled excludes a date range", code: "INVALID_SCHEDULED_FILTER" }) : { success: true, data: { kind: "unscheduled" } };
  if (from && through) return from > through ? err({ message: "Invalid scheduled interval", code: "INVALID_SCHEDULED_FILTER" }) : { success: true, data: { kind: "between", from, through } };
  if (from) return { success: true, data: { kind: "from", from } };
  if (through) return { success: true, data: { kind: "through", through } };
  return { success: true, data: { kind: "all" } };
}

export const paymentStates = ["none", "partial", "paid", "to_review"] as const;
export const deliveryStates = ["pending", "shipped", "delivered"] as const;
export const deliveryMethods = ["home", "agency", "store"] as const;
export const orderSources = ["manual", "whatsapp", "catalog", "in_store"] as const;
export type PaymentStateFilter = (typeof paymentStates)[number];
export type DeliveryStateFilter = (typeof deliveryStates)[number];
export type DeliveryMethodFilter = (typeof deliveryMethods)[number];
export type OrderSourceFilter = (typeof orderSources)[number];

/**
 * `unpaid` and `undelivered` are the web list's work toggles (the `view` meanings, combinable).
 * `payments`, `deliveries`, `methods` and `sources` match any of their values; every filter narrows the others.
 * Payment and delivery filters never match a cancelled order.
 */
export type AggregateCriteria = Readonly<{ page: number; customer: { kind: "all" } | { kind: "general_public" } | { kind: "customer"; customerId: string };
  search?: string; view?: "all" | "unpaid" | "paid" | "undelivered"; cancelled?: "exclude"; searchPhone?: "exclude"; createdFrom?: Date; createdBefore?: Date;
  deliveryStatus?: "pending" | "shipped" | "delivered"; courierId?: string; scheduled?: ScheduledDispatchFilter; shippedFrom?: Date; shippedBefore?: Date;
  unpaid?: true; undelivered?: true; payments?: readonly PaymentStateFilter[]; deliveries?: readonly DeliveryStateFilter[];
  methods?: readonly DeliveryMethodFilter[]; sources?: readonly OrderSourceFilter[]; categoryId?: string; branchIds?: readonly string[] }>;
export type AggregatePage = Readonly<{ items: readonly OrderAggregate[]; page: number; pageSize: 20; total: number }>;
type ListError = Readonly<{ code: "INVALID_ORDER" | "PERSISTENCE_UNAVAILABLE"; message: string }>;

const subsetOf = (values: readonly string[] | undefined, allowed: readonly string[]) =>
  values === undefined || (Array.isArray(values) && values.length > 0 && values.every((value) => allowed.includes(value)));

function invalidCriteria(criteria: AggregateCriteria) {
  return (criteria.customer.kind === "customer" && !z.uuid().safeParse(criteria.customer.customerId).success) ||
    !subsetOf(criteria.payments, paymentStates) || !subsetOf(criteria.deliveries, deliveryStates) ||
    !subsetOf(criteria.methods, deliveryMethods) || !subsetOf(criteria.sources, orderSources) ||
    (criteria.unpaid !== undefined && criteria.unpaid !== true) || (criteria.undelivered !== undefined && criteria.undelivered !== true) ||
    (criteria.categoryId !== undefined && !z.uuid().safeParse(criteria.categoryId).success) ||
    (criteria.branchIds !== undefined && (!criteria.branchIds.length || !criteria.branchIds.every((id) => z.uuid().safeParse(id).success))) ||
    (criteria.search !== undefined && (typeof criteria.search !== "string" || criteria.search.length > 120)) ||
    (criteria.view !== undefined && !["all", "unpaid", "paid", "undelivered"].includes(criteria.view)) ||
    (criteria.cancelled !== undefined && criteria.cancelled !== "exclude") || (criteria.searchPhone !== undefined && criteria.searchPhone !== "exclude") ||
    !Number.isSafeInteger(criteria.page) || criteria.page <= 0 || !Number.isSafeInteger((criteria.page - 1) * 20) ||
    (criteria.createdFrom && !Number.isFinite(criteria.createdFrom.getTime())) ||
    (criteria.createdBefore && !Number.isFinite(criteria.createdBefore.getTime())) ||
    (criteria.createdFrom && criteria.createdBefore && criteria.createdFrom >= criteria.createdBefore) ||
    (criteria.courierId !== undefined && !z.uuid().safeParse(criteria.courierId).success) ||
    (criteria.shippedFrom && !Number.isFinite(criteria.shippedFrom.getTime())) ||
    (criteria.shippedBefore && !Number.isFinite(criteria.shippedBefore.getTime())) ||
    (criteria.shippedFrom && criteria.shippedBefore && criteria.shippedFrom >= criteria.shippedBefore);
}

/** Unpaid and paid are defined over not-cancelled orders, whatever `cancelled` says. */
function normalized(criteria: AggregateCriteria): AggregateCriteria {
  const excludesCancelled = criteria.view === "unpaid" || criteria.view === "paid";
  return { ...criteria, ...(excludesCancelled ? { cancelled: "exclude" as const } : {}), ...(criteria.search !== undefined ? { search: criteria.search.trim() } : {}) };
}

/** The criteria as every read over the listing filters takes them: refused when malformed, normalized otherwise. */
export function checkedCriteria(criteria: AggregateCriteria): Result<AggregateCriteria, ListError> {
  if (invalidCriteria(criteria)) return err({ code: "INVALID_ORDER", message: "Invalid listing criteria" });
  return ok(normalized(criteria));
}

export async function listOrderAggregates(criteria: AggregateCriteria, context: OrderAccess,
  find: (criteria: AggregateCriteria, companyId: CompanyId) => Promise<Result<AggregatePage, ListError>>): Promise<Result<AggregatePage, ListError>> {
  const checked = checkedCriteria(criteria);
  return checked.success ? find(checked.data, context.companyId) : checked;
}

/** How many orders match the criteria, ignoring the page: the list toggles' counters and the filters drawer's button. */
export async function countOrderAggregates(criteria: AggregateCriteria, context: OrderAccess,
  count: (criteria: AggregateCriteria, companyId: CompanyId) => Promise<Result<number, ListError>>): Promise<Result<number, ListError>> {
  const checked = checkedCriteria(criteria);
  return checked.success ? count(checked.data, context.companyId) : checked;
}
