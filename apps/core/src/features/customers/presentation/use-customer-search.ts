import { useCallback, useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { customerSearchQuerySchema, customerSearchResponseSchema, type CustomerSummaryJson } from "@shared/contracts/customers";
import { stripSpaces } from "@shared/customer-identity";
import { jsonBody, requestJson } from "@core/app/lib/request";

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

/** `POST /api/customers/search`, which only reads: the customers whose document or phone starts with `q`, with their «Pago favorito». */
export const customerSearch = (q: string) => ({
  queryKey: ["customers", "search", q],
  queryFn: ({ signal }: Readonly<{ signal: AbortSignal }>) =>
    requestJson("/api/customers/search?include=favorite", customerSearchResponseSchema, { ...jsonBody("POST", { q }), signal }),
});

// A text the route would refuse (a dot, an accent) finds nobody: no request leaves.
const searchable = (query: string) => query.length >= customerSearchMinLength && customerSearchQuerySchema.safeParse(query).success;

/**
 * Debounced customer search: it starts at 3 characters, 250 ms after the last keystroke, and only the answer to the latest text
 * is shown. Spaces do not count.
 */
export function useCustomerSearch(): CustomerSearch {
  const [text, setTextState] = useState("");
  const [asked, setAsked] = useState("");
  const query = stripSpaces(text);
  const wanted = searchable(query);
  useEffect(() => {
    if (!wanted || asked === query) return;
    const timer = setTimeout(() => setAsked(query), customerSearchDebounceMs);
    return () => clearTimeout(timer);
  }, [query, wanted, asked]);
  // The last results stay listed while the next ones are asked; a text that asks nothing forgets them.
  const { data, isFetching, isError, refetch } = useQuery({
    ...customerSearch(asked),
    enabled: asked !== "",
    placeholderData: keepPreviousData,
    initialData: asked === "" ? { customers: [], truncated: false, hasCustomers: false } : undefined,
  });

  const view = useMemo((): CustomerSearchView => {
    if (query === "") return { kind: "idle" };
    if (query.length < customerSearchMinLength) return { kind: "short" };
    if (!wanted) return { kind: "empty", query };
    if (asked !== query || isFetching) return { kind: "searching", previous: data?.customers ?? [] };
    if (!data) return { kind: "error" };
    if (data.customers.length > 0) return { kind: "results", customers: data.customers, truncated: data.truncated };
    return data.hasCustomers ? { kind: "empty", query } : { kind: "none", query };
  }, [query, wanted, asked, isFetching, data]);

  const setText = useCallback((next: string) => {
    setTextState(next);
    // After a failure the next text is asked again, even one that ends as the failed one.
    if (!searchable(stripSpaces(next)) || isError) setAsked("");
  }, [isError]);
  const retry = useCallback(() => { if (wanted) void refetch(); }, [wanted, refetch]);
  return useMemo(() => ({ text, view, setText, retry }), [text, view, setText, retry]);
}
