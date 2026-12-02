// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useProductSearch, type ProductSearch } from "@core/src/features/social-publications/presentation/use-product-search";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const item = (name: string) => ({ id: crypto.randomUUID(), name, hidden: false, variantCount: 1, activeVariantCount: 1, minSalePrice: null, hasDifferentPrices: false, totalStock: 1 });
type Pending = { url: URL; signal: AbortSignal; resolve: (names: string[], total?: number) => void; fail: () => void };

describe("useProductSearch", () => {
  let root: Root | undefined;
  let pending: Pending[];
  let latest: ProductSearch;

  beforeEach(() => {
    vi.useFakeTimers();
    pending = [];
    vi.stubGlobal("fetch", vi.fn((input: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
      const signal = init.signal!;
      signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      pending.push({ url: new URL(input, "http://localhost"), signal,
        resolve: (names, total) => resolve(new Response(JSON.stringify({ items: names.map(item), page: 1, pageSize: 20, total: total ?? names.length }), { status: 200 })),
        fail: () => resolve(new Response("{}", { status: 500 })) });
    })));
  });
  afterEach(() => { act(() => root?.unmount()); root = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });

  function Probe() { latest = useProductSearch(); return null; }
  const render = () => act(async () => { root ??= createRoot(document.createElement("div")); root.render(createElement(Probe)); });
  const settle = (work: () => void) => act(async () => { work(); await vi.advanceTimersByTimeAsync(0); });
  const names = () => latest.products.map((entry) => entry.name);

  test("sends no request until the picker opens, then loads the newest products", async () => {
    await render();
    expect(pending).toHaveLength(0);
    await settle(() => latest.open());
    expect(pending).toHaveLength(1);
    expect(pending[0].url.pathname).toBe("/api/products");
    expect(pending[0].url.searchParams.get("sort")).toBe("recent");
    expect(pending[0].url.searchParams.has("search")).toBe(false);
    expect(latest.status).toBe("loading");
    await settle(() => pending[0].resolve(["Casaca"]));
    expect(latest.status).toBe("ready");
    expect(names()).toEqual(["Casaca"]);
  });

  test("sends one request after typing casaca quickly", async () => {
    await render();
    await settle(() => latest.open());
    await settle(() => pending[0].resolve(["Polo"]));
    for (const text of ["c", "ca", "cas", "casa", "casac", "casaca"]) {
      await settle(() => latest.setText(text));
      await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    }
    expect(pending).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(pending).toHaveLength(2);
    expect(pending[1].url.searchParams.get("search")).toBe("casaca");
  });

  test("drops the answer of an older search that arrives after a newer one", async () => {
    await render();
    await settle(() => latest.open());
    await settle(() => pending[0].resolve(["Polo"]));
    await settle(() => latest.setText("casaca"));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    await settle(() => latest.setText("casaca negra"));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(pending[1].signal.aborted).toBe(true);
    await settle(() => pending[2].resolve(["Casaca negra"]));
    await settle(() => pending[1].resolve(["Casaca azul"]));
    expect(names()).toEqual(["Casaca negra"]);
  });

  test("answers the empty text again from memory while the picker stays open", async () => {
    await render();
    await settle(() => latest.open());
    await settle(() => pending[0].resolve(["Polo"]));
    await settle(() => latest.setText("casaca"));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    await settle(() => pending[1].resolve(["Casaca"]));
    await settle(() => latest.setText(""));
    expect(pending).toHaveLength(2);
    expect(names()).toEqual(["Polo"]);
    expect(latest.status).toBe("ready");
  });

  test("reports a failed search and searches again on retry", async () => {
    await render();
    await settle(() => latest.open());
    await settle(() => pending[0].fail());
    expect(latest.status).toBe("error");
    await settle(() => latest.retry());
    expect(pending).toHaveLength(2);
    await settle(() => pending[1].resolve(["Polo"]));
    expect(latest.status).toBe("ready");
  });

  test("treats an answer that is not a product list as a failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ unexpected: true }), { status: 200 })));
    await render();
    await settle(() => latest.open());
    expect(latest.status).toBe("error");
  });

  test("reports the total so the picker can say it shows only the first products", async () => {
    await render();
    await settle(() => latest.open());
    await settle(() => pending[0].resolve(["Polo"], 45));
    expect(latest.total).toBe(45);
  });

  test("forgets what it cached once the picker is closed", async () => {
    await render();
    await settle(() => latest.open());
    await settle(() => pending[0].resolve(["Polo"]));
    await settle(() => latest.close());
    await settle(() => latest.open());
    expect(pending).toHaveLength(2);
  });

  test("shows Buscando with no stale rows when the picker is opened again after a search", async () => {
    await render();
    await settle(() => latest.open());
    await settle(() => pending[0].resolve(["Polo", "Casaca"]));
    await settle(() => latest.setText("casaca"));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    await settle(() => pending[1].resolve(["Casaca"]));
    await settle(() => latest.close());
    await settle(() => latest.open());
    expect(latest.status).toBe("loading");
    expect(latest.text).toBe("");
    expect(names()).toEqual([]);
  });
});
