import { useCallback, useEffect, useRef, useState } from "react";
import type { SaleProduct } from "@shared/in-store-sale";
import { saleApi } from "@mobile/features/in-store-sales/composition";
import type { CatalogPart, StockUnits } from "@mobile/features/in-store-sales/domain/sale-reads";

/** Initial value, adjustable: the pause in typing before a search is sent. */
const searchPauseMs = 250;
/** The availability the catalog caps at: 99 means «99 or more». */
const cappedAt = 99;

type Loaded = Readonly<{
  /** What was asked for: another one is still loading. */
  key: string;
  branchId: string | null;
  products: readonly SaleProduct[];
  categories: NonNullable<CatalogPart["categories"]>;
  next: string | null;
  failed: boolean;
  /** The text the products on screen were searched with. */
  text: string;
  more: "idle" | "loading" | "failed";
  /** A pull to read again that failed: the products read before stay. */
  stale: boolean;
}>;

const nothing: Loaded = { key: "", branchId: null, products: [], categories: [], next: null, failed: false, text: "", more: "idle", stale: false };

/** The catalog in parts, by category and search, of the warehouse of one branch. */
export function useSaleCatalog({ branchId, ready, text, category, onBranchRefused }: Readonly<{
  branchId: string | null; ready: boolean; text: string; category: string | null; onBranchRefused: () => void;
}>) {
  const query = text.trim();
  const [typed, setTyped] = useState(query);
  // Clearing the search brings the whole catalog back at once.
  const asked = query === "" ? "" : typed;
  useEffect(() => {
    const timer = setTimeout(() => setTyped(query), query === "" ? 0 : searchPauseMs);
    return () => clearTimeout(timer);
  }, [query]);

  const key = JSON.stringify([branchId, category, asked]);
  const [state, setState] = useState<Loaded>(nothing);
  const current = useRef(state);
  const update = useCallback((change: (before: Loaded) => Loaded) => setState((current.current = change(current.current))), []);
  const request = useRef<AbortController | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  /** A first part is being read: no further one is asked for, so the answer never leaves a gap in the list. */
  const reading = useRef(false);

  /** Reads the first part; `again` is a pull to read what is on screen once more. */
  const load = useCallback((again: boolean) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    reading.current = true;
    void saleApi.catalog({ branchId, text: asked, category, after: null }, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      reading.current = false;
      setRefreshing(false);
      if (!result.success) {
        if (result.error.code === "BRANCH_NOT_ALLOWED") onBranchRefused();
        update((before) => again && before.key === key && !before.failed ? { ...before, stale: true }
          : { ...before, key, branchId, products: [], next: null, failed: true, more: "idle", stale: false });
        return;
      }
      const { products, next, categories } = result.data;
      update((before) => ({ key, branchId, products, next, categories: categories ?? before.categories, failed: false, text: asked, more: "idle", stale: false }));
    });
  }, [branchId, asked, category, key, onBranchRefused, update]);

  useEffect(() => {
    if (ready) load(false);
    return () => request.current?.abort();
  }, [ready, load]);

  /** The following part, asked for once at a time. */
  const loadMore = useCallback(async (again = false) => {
    const { key: loaded, failed, next, more, branchId: loadedBranch, text: loadedText } = current.current;
    const controller = request.current;
    if (reading.current || loaded !== key || failed || !next || !controller || more === "loading" || (more === "failed" && !again)) return;
    update((before) => ({ ...before, more: "loading" }));
    const result = await saleApi.catalog({ branchId: loadedBranch, text: loadedText, category, after: next }, controller.signal);
    // A pull to read again gave this part up, or already replaced the list it followed.
    if (controller.signal.aborted || current.current.more !== "loading") return;
    if (!result.success) {
      if (result.error.code === "BRANCH_NOT_ALLOWED") onBranchRefused();
      update((before) => ({ ...before, more: "failed" }));
      return;
    }
    update((before) => ({ ...before, products: [...before.products, ...result.data.products], next: result.data.next, more: "idle" }));
  }, [category, key, onBranchRefused, update]);

  /** The units just read, on the cards that are loaded. */
  const restock = useCallback((units: StockUnits) => {
    const available = new Map(units.map((line) => [line.variantId, Math.min(cappedAt, line.available)]));
    update((before) => ({ ...before, products: before.products.map((product) => product.variants.some((variant) => available.has(variant.variantId))
      ? { ...product, variants: product.variants.map((variant) => ({ ...variant, available: available.get(variant.variantId) ?? variant.available })) }
      : product) }));
  }, [update]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    // The part being read is given up with the rest, so it can be asked for again.
    update((before) => before.more === "loading" ? { ...before, more: "idle" } : before);
    load(true);
  }, [load, update]);
  const retry = useCallback(() => { update((before) => ({ ...before, key: "" })); load(false); }, [load, update]);
  const status: "loading" | "ready" | "failed" = state.key !== key ? "loading" : state.failed ? "failed" : "ready";
  // Another branch has other units, so its products are not shown while these load.
  const products = state.branchId === branchId ? state.products : [];
  return { ...state, products, status, refreshing, loadMore, retry, refresh, restock };
}
export type SaleCatalogState = ReturnType<typeof useSaleCatalog>;
