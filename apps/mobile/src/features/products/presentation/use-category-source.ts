import { useCallback, useRef, useState } from "react";
import type { Result } from "@shared/result";
import type { ProductCategory } from "../domain/product";
import type { ListCategoriesError } from "../infrastructure/product-api";
import { isOnline } from "@mobile/shared/infrastructure/is-online";

/** The company's categories as the sheet sees them: loaded once per form, never while typing. */
export type CategorySource = Readonly<{
  status: "idle" | "loading" | "ready" | "error";
  categories: readonly ProductCategory[];
  /** The first call loads the list; later ones do nothing (the sheet calls it every time it opens). */
  load: () => void;
  /** Loads again (Reintentar, or after a save that may have created categories); does nothing before the first load. */
  reload: () => void;
}>;

type State = Readonly<{ status: CategorySource["status"]; categories: readonly ProductCategory[] }>;

/** Offline goes straight to the error state without a request; an answer that is not from the latest load is ignored. */
export function useCategorySource(loadCategories: () => Promise<Result<readonly ProductCategory[], ListCategoriesError>>): CategorySource {
  const [state, setState] = useState<State>({ status: "idle", categories: [] });
  const latest = useRef(0);
  const status = useRef<State["status"]>("idle");
  const run = useCallback(async () => {
    const turn = ++latest.current;
    status.current = "loading";
    setState((current) => ({ ...current, status: "loading" }));
    const result = await isOnline() ? await loadCategories() : null;
    if (turn !== latest.current) return;
    status.current = result?.success ? "ready" : "error";
    setState(result?.success ? { status: "ready", categories: result.data } : { status: "error", categories: [] });
  }, [loadCategories]);
  const load = useCallback(() => { if (status.current === "idle") void run(); }, [run]);
  const reload = useCallback(() => { if (status.current !== "idle") void run(); }, [run]);
  return { ...state, load, reload };
}
