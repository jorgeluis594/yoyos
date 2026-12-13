import { dialCodeOf, splitPhone } from "@shared/phone";
import { customerSearchPattern, stripSpaces, type CustomerDocumentTypeJson } from "@shared/customer-identity";
import type { OrderBilling } from "@shared/orders-billing";

/** A customer's personal document; the API adapter parses it with the shared contract, so it is valid by construction. */
export type CustomerDocument = Readonly<{ type: CustomerDocumentTypeJson; number: string }>;
export type CustomerSummary = Readonly<{ id: string; name: string; phone: string | null; document: CustomerDocument | null; lastBilling: OrderBilling | null }>;

export const minSearchLength = 3;
export const searchResultLimit = 20;

/** What the sheet shows while the seller searches; every state has its own text and actions. */
export type SearchState =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "too_short" }>
  | Readonly<{ kind: "searching"; previous: readonly CustomerSummary[] }>
  | Readonly<{ kind: "results"; customers: readonly CustomerSummary[]; truncated: boolean }>
  | Readonly<{ kind: "empty"; text: string }>
  | Readonly<{ kind: "no_customers" }>
  | Readonly<{ kind: "error" }>;

export const idleSearch: SearchState = { kind: "idle" };

const shownCustomers = (state: SearchState): readonly CustomerSummary[] =>
  state.kind === "results" ? state.customers : state.kind === "searching" ? state.previous : [];

/** The query the typed text stands for, or why no request is made: nothing typed, too short, or not a document or phone. */
export function parseSearchText(text: string): Readonly<{ kind: "query"; q: string }> | Readonly<{ kind: "idle" | "too_short" | "unmatchable" }> {
  const q = stripSpaces(text);
  if (q === "") return { kind: "idle" };
  if (q.replace(/^\+/, "").length < minSearchLength) return { kind: "too_short" };
  return customerSearchPattern.test(q) ? { kind: "query", q } : { kind: "unmatchable" };
}

/** The state right after the seller types: previous results stay visible while a new search is on its way. */
export function typedSearchState(text: string, current: SearchState): SearchState {
  const parsed = parseSearchText(text);
  if (parsed.kind === "idle" || parsed.kind === "too_short") return { kind: parsed.kind };
  if (parsed.kind === "unmatchable") return { kind: "empty", text: text.trim() };
  return { kind: "searching", previous: shownCustomers(current) };
}

export function answeredSearchState(text: string, response: Readonly<{ customers: readonly CustomerSummary[]; truncated: boolean; hasCustomers: boolean }>): SearchState {
  if (response.customers.length > 0) return { kind: "results", customers: response.customers, truncated: response.truncated };
  return response.hasCustomers ? { kind: "empty", text: text.trim() } : { kind: "no_customers" };
}

/** "+51977909427" as "+51 977 909 427"; a number that is not international is shown as typed. */
export function formatPhone(phone: string): string {
  const split = splitPhone(phone);
  if (!split) return phone;
  return `+${dialCodeOf(split.country)} ${split.national.replace(/(\d{3})(?=\d)/g, "$1 ")}`;
}
