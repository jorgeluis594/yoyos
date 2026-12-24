// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useVariantSearch } from "@core/src/features/products/presentation/stock-variant-combobox";
import { renderWithQueries } from "@core/tests/render-with-queries";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let container: HTMLDivElement;
let root: Root;
const held: { model: ReturnType<typeof useVariantSearch> | null } = { model: null };
const current = () => held.model!;
let calls: string[];
let resolvers: Map<string, (response: Response) => void>;
beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  resolvers = new Map();
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    const search = new URL(url, "http://localhost").searchParams.get("search")!;
    calls.push(search);
    return new Promise<Response>((resolve) => resolvers.set(search, resolve));
  }));
  container = document.body.appendChild(document.createElement("div")); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function Probe() { const hook = useVariantSearch(300); useEffect(() => { held.model = hook; }); return null; }
const products = (...names: string[]) => Response.json({ products: names.map((name) => ({ id: "6f1b1b7e-2b9a-4a8e-9a53-7c7d1b6c0a11", name, hidden: false, hasOptions: false,
  variants: [{ id: "6f1b1b7e-2b9a-4a8e-9a53-7c7d1b6c0a12", optionValues: [], sku: null, stock: 4, status: "active" }] })) });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const answer = async (search: string, response: Response) => { await act(async () => { resolvers.get(search)!(response); }); await wait(1); };
const type = async (text: string) => { act(() => current().setText(text)); };

test("the search waits about 300 ms, starts at 1 character and shows only the answer to the latest text", async () => {
  await renderWithQueries(root, <Probe />);
  await type("p");
  await wait(100);
  await type("po");
  await wait(299);
  expect(calls).toEqual([]);
  await wait(1);
  expect(calls).toEqual(["po"]);
  await type("pol");
  await wait(300);
  expect(calls).toEqual(["po", "pol"]);
  // The answer to «po» arrives after «pol» was asked: it is not shown.
  await answer("po", products("Polo"));
  expect(current().view.kind).toBe("searching");
  await answer("pol", products("Polera"));
  expect(current().view).toMatchObject({ kind: "results", entries: [{ product: { name: "Polera" } }] });
});

test("typing fast leaves the results of the last text, keeping the previous ones listed and forgetting them once emptied", async () => {
  await renderWithQueries(root, <Probe />);
  await type("pol");
  await wait(300);
  await type("polo");
  await wait(300);
  await type("polo r");
  await wait(300);
  await answer("polo r", products("Polo rojo"));
  await answer("pol", products("Polera"));
  expect(current().view).toMatchObject({ kind: "results", entries: [{ product: { name: "Polo rojo" } }] });
  await type("polo ro");
  expect(current().view).toMatchObject({ kind: "searching", previous: [{ product: { name: "Polo rojo" } }] });
  await type("");
  await type("c");
  expect(current().view).toEqual({ kind: "searching", previous: [] });
});

test("a failed search shows the error and Reintentar asks again; an empty answer says nothing was found", async () => {
  await renderWithQueries(root, <Probe />);
  await type("polo");
  await wait(300);
  await answer("polo", new Response("{}", { status: 503 }));
  expect(current().view.kind).toBe("error");
  act(() => current().retry());
  await wait(1);
  expect(calls).toEqual(["polo", "polo"]);
  await answer("polo", products());
  expect(current().view.kind).toBe("empty");
  await type("");
  expect(current().view.kind).toBe("idle");
});

test("after a failed search, any edit asks again, even one that ends as the failed text", async () => {
  await renderWithQueries(root, <Probe />);
  const fail = () => answer("polo", new Response("{}", { status: 503 }));
  await type("polo");
  await wait(300);
  await fail();
  // A trailing space.
  await type("polo ");
  await wait(300);
  expect(calls).toHaveLength(2);
  await fail();
  expect(current().view.kind).toBe("error");
  act(() => current().retry());
  await wait(1);
  expect(calls).toHaveLength(3);
  await fail();
  // Typed and deleted within the pause, rendered apart and then together.
  await type("polo x");
  await type("polo");
  await wait(300);
  expect(calls).toHaveLength(4);
  await fail();
  act(() => { current().setText("polox"); current().setText("polo"); });
  await wait(300);
  expect(calls).toEqual(["polo", "polo", "polo", "polo", "polo"]);
});
