import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { customerSearchQuerySchema, type CustomerSummaryJson } from "@shared/contracts/customers";
import { stripSpaces } from "@shared/customer-identity";
import { fetchCustomerSearch, type CustomerSearchAnswer } from "@core/src/features/customers/presentation/customer-client";

export const customerSearchDebounceMs = 250;
export const customerSearchMinLength = 3;

/** What the search shows. `searching` keeps the previous results on screen until the new ones arrive. */
export type CustomerSearchView =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "short" }>
  | Readonly<{ kind: "searching"; previous: readonly CustomerSummaryJson[] }>
  | Readonly<{ kind: "results"; customers: readonly CustomerSummaryJson[]; truncated: boolean }>
  | Readonly<{ kind: "empty"; query: string }>
  | Readonly<{ kind: "none"; query: string }>
  | Readonly<{ kind: "error" }>;

export type CustomerSearch = Readonly<{ text: string; view: CustomerSearchView; setText: (text: string) => void; retry: () => void }>;

const resultsOf = (view: CustomerSearchView): readonly CustomerSummaryJson[] => view.kind === "results" ? view.customers : view.kind === "searching" ? view.previous : [];

/**
 * Debounced, abortable customer search: it starts at 3 characters, 250 ms after the last keystroke, a new search aborts the
 * previous request and only the latest answer is shown. Spaces do not count.
 */
export function useCustomerSearch({ debounceMs = customerSearchDebounceMs, search = fetchCustomerSearch }: Readonly<{
  debounceMs?: number; search?: (q: string, signal: AbortSignal) => Promise<CustomerSearchAnswer | null>;
}> = {}): CustomerSearch {
  const [text, setTextState] = useState("");
  const [view, setView] = useState<CustomerSearchView>({ kind: "idle" });
  const controller = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(0);
  const current = useRef("");
  const shown = useRef<readonly CustomerSummaryJson[]>([]);

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    controller.current?.abort();
    controller.current = null;
    latest.current += 1;
  }, []);

  const show = useCallback((next: CustomerSearchView) => { shown.current = resultsOf(next); setView(next); }, []);

  const run = useCallback(async (query: string) => {
    cancel();
    const request = new AbortController();
    controller.current = request;
    const ticket = latest.current;
    setView({ kind: "searching", previous: shown.current });
    const answer = await search(query, request.signal);
    if (request.signal.aborted || ticket !== latest.current) return;
    controller.current = null;
    if (!answer) { show({ kind: "error" }); return; }
    if (answer.customers.length > 0) show({ kind: "results", customers: answer.customers, truncated: answer.truncated });
    else show(answer.hasCustomers ? { kind: "empty", query } : { kind: "none", query });
  }, [cancel, search, show]);

  const setText = useCallback((next: string) => {
    current.current = next;
    setTextState(next);
    cancel();
    const query = stripSpaces(next);
    if (query === "") { show({ kind: "idle" }); return; }
    if (query.length < customerSearchMinLength) { show({ kind: "short" }); return; }
    // A text the route would refuse (a dot, an accent) finds nobody: no request leaves.
    if (!customerSearchQuerySchema.safeParse(query).success) { show({ kind: "empty", query }); return; }
    setView({ kind: "searching", previous: shown.current });
    timer.current = setTimeout(() => { timer.current = null; void run(query); }, debounceMs);
  }, [cancel, debounceMs, run, show]);

  const retry = useCallback(() => {
    const query = stripSpaces(current.current);
    if (query.length >= customerSearchMinLength && customerSearchQuerySchema.safeParse(query).success) void run(query);
  }, [run]);

  useEffect(() => cancel, [cancel]);
  return useMemo(() => ({ text, view, setText, retry }), [text, view, setText, retry]);
}
