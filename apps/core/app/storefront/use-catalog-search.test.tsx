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
  return { q: params.get("q") ?? "", categoryId: (params.get("categoria") as CategoryId | null) };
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


/** A home route whose button pushes the listing (with or without the home's state) and a listing route whose field takes the hook's ref. */
async function mountWithHome(entries: Parameters<ReturnType<typeof createRoutesStub>>[0]["initialEntries"], initialIndex: number) {
  function Home() {
    const navigate = useNavigate();
    return <>
      <button type="button" data-go="focus" onClick={() => navigate("/productos?q=vestido", { state: { focusSearch: true } })}>buscar</button>
      <button type="button" data-go="plain" onClick={() => navigate("/productos?q=vestido")}>ver</button>
    </>;
  }
  function Listing() {
    const navigate = useNavigate();
    control = useCatalogSearch(useLoaderData<ReturnType<typeof listing>>());
    return <><input ref={control.attachField} defaultValue={control.typed} /><button type="button" data-go="back" onClick={() => navigate(-1)}>atrás</button><a data-go="home" href="/">inicio</a></>;
  }
  const Stub = createRoutesStub([{ path: "/", Component: Home }, { path: "/productos", Component: Listing, loader: ({ request }: { request: Request }) => listing(request) }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<Stub initialEntries={entries} initialIndex={initialIndex} />));
}
const click = async (go: string) => act(async () => container.querySelector<HTMLElement>(`[data-go="${go}"]`)!.click());
const field = () => container.querySelector("input")!;

test("focuses the listing's field with the caret at the end on a push from the home's search", async () => {
  await mountWithHome(["/"], 0);
  await click("focus");
  await vi.waitFor(() => expect(field()).toBeTruthy());
  expect(document.activeElement).toBe(field());
  expect(field().value).toBe("vestido");
  expect([field().selectionStart, field().selectionEnd]).toEqual([7, 7]);
});

test("does not focus the listing's field when its entry is restored by Back or Volver al catálogo after a search from the home", async () => {
  // The entry the home's search pushed, reached again by Back: navigation type POP.
  await mountWithHome(["/", { pathname: "/productos", search: "?q=vestido", state: { focusSearch: true } }], 1);
  await vi.waitFor(() => expect(field()).toBeTruthy());
  expect(document.activeElement).not.toBe(field());
});

test("does not focus the listing's field on a push without focusSearch", async () => {
  await mountWithHome(["/"], 0);
  await click("plain");
  await vi.waitFor(() => expect(field()).toBeTruthy());
  expect(document.activeElement).not.toBe(field());
});
