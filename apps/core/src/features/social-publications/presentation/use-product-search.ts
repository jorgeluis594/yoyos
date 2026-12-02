import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { z } from "zod";
import { productListResponseSchema } from "@shared/contracts/products";

export type ProductChoice = z.infer<typeof productListResponseSchema>["items"][number];
export type ProductSearchStatus = "idle" | "loading" | "ready" | "error";

export type ProductSearch = Readonly<{
  text: string; status: ProductSearchStatus; products: readonly ProductChoice[]; total: number;
  open: () => void; close: () => void; setText: (text: string) => void; retry: () => void;
}>;

export const productSearchDebounceMs = 250;
/** The product list's own page size: with more matches the picker says it shows only the first ones. */
export const productSearchLimit = 20;

type Page = Readonly<{ products: readonly ProductChoice[]; total: number }>;

async function readProducts(text: string, signal: AbortSignal): Promise<Page | null> {
  const query = new URLSearchParams({ sort: "recent", pageSize: String(productSearchLimit), ...(text === "" ? {} : { search: text }) });
  const response = await fetch(`/api/products?${query}`, { signal });
  if (!response.ok) return null;
  const parsed = productListResponseSchema.safeParse(await response.json());
  return parsed.success ? { products: parsed.data.items, total: parsed.data.total } : null;
}

/**
 * Debounced, abortable `GET /api/products` for the shown-products picker: the latest request wins, the previous results stay
 * while a new one loads, and only the empty text is cached, until the picker closes. A closed picker sends nothing.
 */
export function useProductSearch({ debounceMs = productSearchDebounceMs }: Readonly<{ debounceMs?: number }> = {}): ProductSearch {
  const [text, setTextState] = useState("");
  const [status, setStatus] = useState<ProductSearchStatus>("idle");
  const [page, setPage] = useState<Page>({ products: [], total: 0 });
  const emptyText = useRef<Page | null>(null);
  const controller = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(0);
  const isOpen = useRef(false);
  const currentText = useRef("");

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    controller.current?.abort();
    controller.current = null;
    latest.current += 1;
  }, []);

  const load = useCallback(async (next: string) => {
    cancel();
    const query = next.trim();
    if (query === "" && emptyText.current) { setPage(emptyText.current); setStatus("ready"); return; }
    const request = new AbortController();
    controller.current = request;
    const ticket = latest.current;
    setStatus("loading");
    const result = await readProducts(query, request.signal).catch(() => null);
    if (request.signal.aborted || ticket !== latest.current) return;
    controller.current = null;
    if (!result) { setStatus("error"); return; }
    if (query === "") emptyText.current = result;
    setPage(result);
    setStatus("ready");
  }, [cancel]);

  const open = useCallback(() => {
    isOpen.current = true;
    currentText.current = "";
    setTextState("");
    void load("");
  }, [load]);
  const close = useCallback(() => { isOpen.current = false; emptyText.current = null; cancel(); setPage({ products: [], total: 0 }); setStatus("idle"); }, [cancel]);
  const setText = useCallback((next: string) => {
    currentText.current = next;
    setTextState(next);
    if (!isOpen.current) return;
    if (next.trim() === "") { void load(""); return; }
    cancel();
    // The products on screen answer an older text: «ready» must not claim otherwise while the search waits out its debounce.
    setStatus("loading");
    timer.current = setTimeout(() => { timer.current = null; void load(next); }, debounceMs);
  }, [cancel, load, debounceMs]);
  const retry = useCallback(() => { void load(currentText.current); }, [load]);
  useEffect(() => cancel, [cancel]);

  return useMemo(() => ({ text, status, products: page.products, total: page.total, open, close, setText, retry }), [text, status, page, open, close, setText, retry]);
}
