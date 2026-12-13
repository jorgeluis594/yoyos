import { startReaderTriggers } from "./reader-triggers";

function setup() {
  const listeners = { connected: [] as (() => void)[], active: [] as (() => void)[] };
  const drain = jest.fn(async () => {});
  const stop = startReaderTriggers({
    drain,
    onConnectivityRestored: (listener) => { listeners.connected.push(listener); return () => { listeners.connected = []; }; },
    onAppActive: (listener) => { listeners.active.push(listener); return () => { listeners.active = []; }; },
  });
  return { listeners, drain, stop };
}

test("drains when connectivity returns and when the app comes to the foreground", () => {
  const { listeners, drain } = setup();
  listeners.connected.forEach((listener) => listener());
  listeners.active.forEach((listener) => listener());
  expect(drain).toHaveBeenCalledTimes(2);
});

test("stops listening", () => {
  const { listeners, drain, stop } = setup();
  stop();
  listeners.connected.forEach((listener) => listener());
  expect(drain).not.toHaveBeenCalled();
});
