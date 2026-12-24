import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { notifyManager, QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "@core/app/lib/query-client";

// The library tells React in a timer by default, which `act` does not wait for.
notifyManager.setScheduler(queueMicrotask);

/** Renders with a new client, the one of the private layout. */
export async function renderWithQueries(root: Root, element: ReactNode) {
  const client = createQueryClient();
  await act(async () => root.render(<QueryClientProvider client={client}>{element}</QueryClientProvider>));
}
