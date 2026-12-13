import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { catalogAddress } from "@core/src/features/catalog/presentation/browse-schemas";
import type { HomeSearchControl } from "@core/app/storefront/layout-types";

/** The same rule as the listing's field: 2 or more trimmed characters apply, anything shorter is no search. */
const searchTerm = (value: string) => (value.trim().length >= 2 ? value.trim() : "");

/**
 * The store home's field: its text and the listing's 300 ms debounce. Applying a term pushes `/productos?q=…` with `focusSearch`
 * state, so Back returns to the home and the listing focuses its own field once.
 */
export function useHomeSearch(): HomeSearchControl {
  const navigate = useNavigate();
  const [typed, type] = useState("");
  useEffect(() => {
    const term = searchTerm(typed);
    if (!term) return;
    const timer = setTimeout(() => navigate(catalogAddress({ q: term, categoryId: null, page: 1 }), { state: { focusSearch: true } }), 300);
    return () => clearTimeout(timer);
  }, [typed, navigate]);
  return { typed, type };
}
