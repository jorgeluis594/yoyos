import type { Result } from "@shared/result";
import { answeredSearchState, idleSearch, parseSearchText, typedSearchState, type CustomerSummary, type SearchState } from "@mobile/features/customers/domain/customer";

type Timers = Readonly<{ setTimeout: (run: () => void, ms: number) => unknown; clearTimeout: (handle: unknown) => void }>;
type Search = (q: string, signal: AbortSignal) => Promise<Result<Readonly<{ customers: readonly CustomerSummary[]; truncated: boolean; hasCustomers: boolean }>, Readonly<{ code: string; message: string }>>>;

export const searchDebounceMs = 250;

/**
 * Debounced customer search. Typing aborts the request in flight, so only the latest text can answer;
 * `retry` repeats the last text at once. States go to `onState`, nothing is queued for later.
 */
export function createCustomerSearch(search: Search, onState: (state: SearchState) => void, timers: Timers = { setTimeout: (run, ms) => setTimeout(run, ms), clearTimeout: handle => clearTimeout(handle as never) }) {
  let state: SearchState = idleSearch;
  let text = "";
  let timer: unknown = null;
  let inFlight: AbortController | null = null;
  const emit = (next: SearchState) => { state = next; onState(next); };
  const cancel = () => { if (timer !== null) timers.clearTimeout(timer); timer = null; inFlight?.abort(); inFlight = null; };
  const run = async () => {
    timer = null;
    const parsed = parseSearchText(text);
    if (parsed.kind !== "query") return;
    const mine = new AbortController();
    inFlight = mine;
    const result = await search(parsed.q, mine.signal);
    if (mine.signal.aborted || inFlight !== mine) return;
    inFlight = null;
    emit(result.success ? answeredSearchState(text, result.data) : { kind: "error" });
  };
  return {
    change: (next: string) => {
      text = next;
      cancel();
      emit(typedSearchState(next, state));
      if (state.kind === "searching") timer = timers.setTimeout(() => void run(), searchDebounceMs);
    },
    retry: () => {
      cancel();
      if (parseSearchText(text).kind !== "query") return;
      emit(typedSearchState(text, state));
      void run();
    },
    dispose: cancel,
  };
}
