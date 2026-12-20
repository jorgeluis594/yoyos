// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { SearchVariants } from "@core/src/features/products/presentation/stock-client";
import { useVariantSearch, type VariantSearchModel } from "@core/src/features/products/presentation/stock-variant-combobox";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let container: HTMLDivElement;
let root: Root;
const held: { model: VariantSearchModel | null } = { model: null };
const current = (): VariantSearchModel => held.model!;
beforeEach(() => { vi.useFakeTimers(); container = document.body.appendChild(document.createElement("div")); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); });

function Probe({ search }: Readonly<{ search: SearchVariants }>) { const hook = useVariantSearch(search, 300); useEffect(() => { held.model = hook; }); return null; }
const product = (name: string) => ({ id: "6f1b1b7e-2b9a-4a8e-9a53-7c7d1b6c0a11", name, hidden: false, hasOptions: false, variants: [{ id: "6f1b1b7e-2b9a-4a8e-9a53-7c7d1b6c0a12", optionValues: [], sku: null, stock: 4, status: "active" }] });

test("the search waits about 300 ms, starts at 1 character and shows only the answer to the latest text", async () => {
  const calls: string[] = [];
  const resolvers = new Map<string, (products: ReturnType<typeof product>[]) => void>();
  const search: SearchVariants = (text) => { calls.push(text); return new Promise((resolve) => resolvers.set(text, (products) => resolve(ok(products)))); };
  act(() => root.render(<Probe search={search} />));
  act(() => current().setText("p"));
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  act(() => current().setText("po"));
  await act(async () => { await vi.advanceTimersByTimeAsync(299); });
  expect(calls).toEqual([]);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(calls).toEqual(["po"]);
  act(() => current().setText("pol"));
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(calls).toEqual(["po", "pol"]);
  // The answer to «po» arrives after «pol» was asked: it is not shown.
  await act(async () => { resolvers.get("po")!([product("Polo")]); });
  expect(current().view.kind).toBe("searching");
  await act(async () => { resolvers.get("pol")!([product("Polera")]); });
  expect(current().view).toMatchObject({ kind: "results", entries: [{ product: { name: "Polera" } }] });
});

test("a failed search shows the error and Reintentar asks again; an empty answer says nothing was found", async () => {
  const answers = [err({ code: "SEARCH_FAILED" as const, message: "x" }), ok([])];
  const search: SearchVariants = async () => answers.shift()!;
  act(() => root.render(<Probe search={search} />));
  act(() => current().setText("polo"));
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(current().view.kind).toBe("error");
  act(() => current().retry());
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(current().view.kind).toBe("empty");
  act(() => current().setText(""));
  expect(current().view.kind).toBe("idle");
});
