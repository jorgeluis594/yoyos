// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createRoutesStub, useLoaderData, useNavigate } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { useCatalogSearch, type CatalogSearchControl } from "@core/app/storefront/use-catalog-search";
import type { CategoryId } from "@core/src/features/products/domain/category";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const polos = "6f0c8f54-2f5b-4b52-9d0c-0a4f2f6f9a11" as CategoryId;
let root: Root | undefined;
let container: HTMLDivElement;
let control: CatalogSearchControl;
afterEach(() => { vi.useRealTimers(); act(() => root?.unmount()); root = undefined; container.remove(); });

const listing = (request: Request) => {
  const params = new URL(request.url).searchParams;
  return { q: params.get("q") ?? "", categoryId: (params.get("categoria") as CategoryId | null), all: params.get("vista") === "todos" };
};

async function mount(entries: string[]) {
  const loader = vi.fn(({ request }: { request: Request }) => listing(request));
  function Probe() {
    const navigate = useNavigate();
    control = useCatalogSearch(useLoaderData<ReturnType<typeof listing>>());
    return <button type="button" onClick={() => navigate(-1)}>atrás</button>;
  }
  const Stub = createRoutesStub([{ path: "/", Component: Probe, loader }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<Stub initialEntries={entries} initialIndex={entries.length - 1} />));
  return loader;
}
const queryOf = (loader: ReturnType<typeof vi.fn>) => new URL(loader.mock.lastCall![0].request.url).searchParams;

test("useCatalogSearch submits the search 300 ms after typing two or more characters, keeping the category", async () => {
  const loader = await mount([`/?categoria=${polos}`]);
  const loads = loader.mock.calls.length;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  act(() => control.type("p"));
  act(() => control.type("polo"));
  await act(async () => { vi.advanceTimersByTime(299); });
  expect(loader).toHaveBeenCalledTimes(loads);
  await act(async () => { vi.advanceTimersByTime(1); });
  vi.useRealTimers();
  await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(loads + 1));
  expect([...queryOf(loader).entries()]).toEqual([["categoria", polos], ["q", "polo"]]);
});

test("useCatalogSearch resets the field to the address search after Back and does not resubmit the old text", async () => {
  const loader = await mount(["/", `/?q=polo`]);
  expect(control.typed).toBe("polo");
  act(() => control.type("casaca"));
  await act(async () => (container.querySelector("button") as HTMLButtonElement).click());
  await vi.waitFor(() => expect(control.typed).toBe(""));
  const loads = loader.mock.calls.length;
  await new Promise((resolve) => setTimeout(resolve, 450));
  expect(control.typed).toBe("");
  expect(loader).toHaveBeenCalledTimes(loads);
});

test("useCatalogSearch page and category links keep the search and drop the page when changing category", async () => {
  await mount([`/?categoria=${polos}&q=polo`]);
  expect(control.active).toBe("polo");
  expect(control.pageLink(1)).toBe(`?categoria=${polos}&q=polo`);
  expect(control.pageLink(3)).toBe(`?categoria=${polos}&q=polo&page=3`);
  expect(control.categoryLink(null)).toBe("?q=polo");
  expect(control.categoryLink("other" as CategoryId)).toBe("?categoria=other&q=polo");
});

test("useCatalogSearch writes /?vista=todos&page=2 and keeps vista on page links", async () => {
  await mount(["/?vista=todos"]);
  expect(control.pageLink(1)).toBe("?vista=todos");
  expect(control.pageLink(2)).toBe("?vista=todos&page=2");
});

test("useCatalogSearch drops vista when the buyer searches or chooses a category", async () => {
  const loader = await mount(["/?vista=todos"]);
  expect(control.categoryLink(null)).toBe("?");
  expect(control.categoryLink("other" as CategoryId)).toBe("?categoria=other");
  const loads = loader.mock.calls.length;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  act(() => control.type("polo"));
  await act(async () => { vi.advanceTimersByTime(300); });
  vi.useRealTimers();
  await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(loads + 1));
  expect([...queryOf(loader).entries()]).toEqual([["q", "polo"]]);
});
