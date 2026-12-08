import { useEffect, useState, type RefCallback } from "react";
import { useLocation, useNavigation, useNavigationType, useSubmit } from "react-router";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { CatalogListing } from "@core/app/storefront/storefront-data";

export type CatalogSearchControl = Readonly<{
  /** Text in the field; resynced to the address's `q` on Back/Forward (POP). */
  typed: string;
  type: (value: string) => void;
  clear: () => void;
  /** The applied search term (2+ trimmed characters, else ""). */
  active: string;
  /** A navigation of this route is loading a different `q`: the grid shows the skeleton. */
  searching: boolean;
  /** A navigation is loading the same `q` (a page change): pagination is busy. */
  turning: boolean;
  /** The field's element: the listing focuses it when a search from the store home opened this entry. */
  attachField: RefCallback<HTMLInputElement>;
  pageLink: (page: number) => string;
  categoryLink: (categoryId: CategoryId | null) => string;
}>;

const searchTerm = (value: string) => (value.trim().length >= 2 ? value.trim() : "");

/** The home's search state: debounced submit, Back/Forward resync, pending states and the links that keep search and category. */
export function useCatalogSearch({ q, categoryId }: Pick<CatalogListing, "q" | "categoryId">): CatalogSearchControl {
  const navigation = useNavigation();
  const location = useLocation();
  const navigationType = useNavigationType();
  const submit = useSubmit();
  const [typed, type] = useState(q);
  const [field, attachField] = useState<HTMLInputElement | null>(null);
  // Only the arrival from the home's search focuses the field: Back, Forward, «Volver al catálogo» and a reload restore the entry (POP) and its scroll.
  useEffect(() => {
    const focusSearch = navigationType === "PUSH" && (location.state as { focusSearch?: boolean } | null)?.focusSearch === true;
    if (!focusSearch || !field) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
    // The field is set once on mount; the arrival's navigation type and state are those of the entry that mounted the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a later navigation of this mounted page must not refocus
  }, [field]);
  // Back or Forward lands on another address of this mounted route (a chip pushes entries): the field shows that address's search, so the debounce never resubmits the old text.
  const [syncedKey, setSyncedKey] = useState(location.key);
  if (syncedKey !== location.key) {
    setSyncedKey(location.key);
    if (navigationType === "POP") type(q);
  }
  const active = searchTerm(q);
  useEffect(() => {
    const term = searchTerm(typed);
    if (term === active) return;
    const timer = setTimeout(() => submit({ ...(categoryId ? { categoria: categoryId } : {}), ...(term ? { q: term } : {}) }, { method: "get", replace: true, preventScrollReset: true }), 300);
    return () => clearTimeout(timer);
  }, [typed, active, categoryId, submit]);
  const pending = navigation.state === "loading" && navigation.location.pathname === location.pathname ? navigation.location : null;
  const searching = pending !== null && (new URLSearchParams(pending.search).get("q") ?? "") !== active;
  // The first page carries no `page`, so it is the same address the store link opens.
  const pageLink = (target: number) => `?${new URLSearchParams({ ...(categoryId ? { categoria: categoryId } : {}), ...(active ? { q: active } : {}), ...(target > 1 ? { page: String(target) } : {}) })}`;
  // A category keeps the search and drops the page.
  const categoryLink = (target: CategoryId | null) => `?${new URLSearchParams({ ...(target ? { categoria: target } : {}), ...(active ? { q: active } : {}) })}`;
  return { typed, type, clear: () => type(""), active, attachField, searching, turning: pending !== null && !searching, pageLink, categoryLink };
}
