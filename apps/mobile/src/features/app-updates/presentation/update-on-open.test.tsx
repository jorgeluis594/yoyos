import { act, render, screen } from "@testing-library/react-native";
import { AppState, Text, type AppStateStatus } from "react-native";
import { ok } from "@shared/functional";
import { UpdateOnOpen, type UpdateOnOpenOperations } from "./update-on-open";

let listeners: ((state: AppStateStatus) => void)[] = [];
const moveTo = async (state: AppStateStatus) => {
  AppState.currentState = state;
  await act(async () => { listeners.forEach((listener) => listener(state)); });
};

beforeEach(() => {
  listeners = [];
  AppState.currentState = "active";
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
    listeners.push(listener as (state: AppStateStatus) => void);
    return { remove: () => { listeners = listeners.filter((item) => item !== listener); } };
  });
});
afterEach(() => { jest.restoreAllMocks(); });

/** `openedBefore` is true by default: the app already mounted once in this process. */
const updates = (downloaded: () => boolean, openedBefore = true): UpdateOnOpenOperations => ({
  hasDownloadedUpdate: downloaded,
  openedBefore: () => openedBefore,
  noteOpening: () => { openedBefore = true; },
  applyDownloadedUpdate: jest.fn(async () => ok("restarting" as const)),
  downloadNewerVersion: jest.fn(async () => undefined),
});
const noNotice = async () => false;
const app = (operations: UpdateOnOpenOperations, hasUnhandledNotice: () => Promise<boolean> = noNotice) =>
  <UpdateOnOpen updates={operations} hasUnhandledNotice={hasUnhandledNotice}><Text>Pedido a medias</Text></UpdateOnOpen>;

test("does not restart when an update finishes downloading while the app is open", async () => {
  let downloaded = false;
  const operations = updates(() => downloaded);
  const view = render(app(operations));
  downloaded = true;
  await moveTo("background");
  await moveTo("active");
  view.rerender(app(operations));
  expect(screen.getByText("Pedido a medias")).toBeTruthy();
  expect(operations.applyDownloadedUpdate).not.toHaveBeenCalled();
  expect(operations.downloadNewerVersion).toHaveBeenCalledTimes(2);
});

test("waits until the app is active before restarting", async () => {
  AppState.currentState = "background";
  const operations = updates(() => true);
  render(app(operations));
  expect(operations.applyDownloadedUpdate).not.toHaveBeenCalled();
  await moveTo("active");
  await moveTo("active");
  expect(operations.applyDownloadedUpdate).toHaveBeenCalledTimes(1);
});

test("draws nothing of the app before restarting with a downloaded update", async () => {
  const operations = updates(() => true);
  render(app(operations));
  await act(async () => {});
  expect(screen.queryByText("Pedido a medias")).toBeNull();
  expect(operations.applyDownloadedUpdate).toHaveBeenCalledTimes(1);
  expect(operations.downloadNewerVersion).not.toHaveBeenCalled();
});

test("draws the app without restarting when it is opened from a notice not handled yet", async () => {
  const operations = updates(() => true);
  render(app(operations, async () => true));
  await act(async () => {});
  expect(screen.getByText("Pedido a medias")).toBeTruthy();
  expect(operations.applyDownloadedUpdate).not.toHaveBeenCalled();
});

test("respects a notice tapped before the app is active", async () => {
  AppState.currentState = "background";
  let tapped = false;
  const operations = updates(() => true);
  render(app(operations, async () => tapped));
  tapped = true;
  await moveTo("active");
  expect(screen.getByText("Pedido a medias")).toBeTruthy();
  expect(operations.applyDownloadedUpdate).not.toHaveBeenCalled();
});

test("does not restart on the first mount of the runtime, and does on the next one", async () => {
  const operations = updates(() => true, false);
  const first = render(app(operations));
  await act(async () => {});
  expect(screen.getByText("Pedido a medias")).toBeTruthy();
  expect(operations.applyDownloadedUpdate).not.toHaveBeenCalled();
  first.unmount();
  render(app(operations));
  await act(async () => {});
  expect(screen.queryByText("Pedido a medias")).toBeNull();
  expect(operations.applyDownloadedUpdate).toHaveBeenCalledTimes(1);
});

test("draws the current version when the app never becomes active, and does not restart later", async () => {
  jest.useFakeTimers();
  AppState.currentState = "background";
  const operations = updates(() => true);
  render(app(operations));
  await act(async () => { jest.advanceTimersByTime(5_000); });
  expect(screen.getByText("Pedido a medias")).toBeTruthy();
  await moveTo("active");
  expect(operations.applyDownloadedUpdate).not.toHaveBeenCalled();
  jest.useRealTimers();
});

test("draws the current version when the restart never happens", async () => {
  jest.useFakeTimers();
  const operations = updates(() => true);
  render(app(operations));
  // The restart is asked for, resolves and nothing restarts.
  await act(async () => {});
  expect(screen.queryByText("Pedido a medias")).toBeNull();
  await act(async () => { jest.advanceTimersByTime(5_000); });
  expect(operations.applyDownloadedUpdate).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Pedido a medias")).toBeTruthy();
  jest.useRealTimers();
});
