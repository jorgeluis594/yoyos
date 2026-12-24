import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { leaveWhenRefused } from "@core/app/lib/access-refusal";

/** Nothing is repeated, kept or held for a connection by itself: a late charge or an old cash amount is worse than asking again. */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({ onError: leaveWhenRefused }),
    mutationCache: new MutationCache({ onError: leaveWhenRefused }),
    defaultOptions: {
      // On the server nothing is dropped by a timer, which would keep the request alive.
      queries: { retry: false, networkMode: "always", refetchOnWindowFocus: false, gcTime: typeof window === "undefined" ? Infinity : 0 },
      mutations: { retry: false, networkMode: "always" },
    },
  });
}
