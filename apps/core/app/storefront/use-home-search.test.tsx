// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createRoutesStub, useLocation } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import type { HomeSearchControl } from "@core/app/storefront/layout-types";
import { useHomeSearch } from "@core/app/storefront/use-home-search";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | undefined;
let container: HTMLDivElement;
let control: HomeSearchControl;
let arrival: { pathname: string; search: string; state: unknown } | null = null;
afterEach(() => { vi.useRealTimers(); act(() => root?.unmount()); root = undefined; container.remove(); arrival = null; });

async function mount() {
  function Home() { control = useHomeSearch(); return <p>home</p>; }
  function Listing() { const { pathname, search, state } = useLocation(); arrival = { pathname, search, state }; return <p>listing</p>; }
  const Stub = createRoutesStub([{ path: "/", Component: Home }, { path: "/productos", Component: Listing }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<Stub initialEntries={["/"]} />));
}
const advance = async (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });

test("useHomeSearch opens /productos?q=… with focusSearch state 300 ms after the last keystroke of 2 or more characters", async () => {
  await mount();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  act(() => control.type("ve"));
  act(() => control.type("vestido"));
  await advance(299);
  expect(arrival).toBeNull();
  await advance(1);
  vi.useRealTimers();
  await vi.waitFor(() => expect(arrival).toEqual({ pathname: "/productos", search: "?q=vestido", state: { focusSearch: true } }));
});

test("useHomeSearch applies nothing for a single character or only spaces", async () => {
  await mount();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  act(() => control.type("v"));
  await advance(500);
  act(() => control.type("   "));
  await advance(500);
  vi.useRealTimers();
  expect(control.typed).toBe("   ");
  expect(arrival).toBeNull();
});
