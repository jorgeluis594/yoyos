import { createPendingOrderSync, retryDelay } from "@mobile/features/orders/application/pending-order-sync";

const flush = () => new Promise((resolve) => setImmediate(resolve));
const fakeTimers = () => {
  const scheduled: { run: () => void; ms: number; handle: number }[] = [];
  const cleared: unknown[] = [];
  return { scheduled, cleared, timers: { setTimeout: (run: () => void, ms: number) => { const handle = scheduled.length + 1; scheduled.push({ run, ms, handle }); return handle; }, clearTimeout: (handle: unknown) => { cleared.push(handle); }, random: () => 1 } };
};

test("the retry delay never drops below one second, even without failures or with tiny jitter", () => {
  expect(retryDelay(0, () => 1)).toBe(2_000);
  expect(retryDelay(1, () => 1)).toBe(2_000);
  expect(retryDelay(1, () => 0.0001)).toBe(1_000);
  expect(retryDelay(1, () => 0.5)).toBe(1_000);
  expect(retryDelay(3, () => 0.25)).toBe(2_000);
  expect(retryDelay(8, () => 1)).toBe(256_000);
  expect(retryDelay(9, () => 1)).toBe(300_000);
});

test("sync does nothing until a company has started and after it has stopped", async () => {
  const sync = jest.fn(async () => ({ waiting: 0 }));
  const { timers } = fakeTimers();
  const worker = createPendingOrderSync(sync, timers);
  worker.trigger(); await flush();
  expect(sync).not.toHaveBeenCalled();
  worker.start("c1"); await flush();
  worker.stop();
  worker.trigger(); await flush();
  expect(sync).toHaveBeenCalledTimes(1);
});

test("starting the company that is already running does not sync again", async () => {
  const sync = jest.fn(async () => ({ waiting: 0 }));
  const worker = createPendingOrderSync(sync, fakeTimers().timers);
  worker.start("c1"); await flush();
  worker.start("c1"); await flush();
  expect(sync).toHaveBeenCalledTimes(1);
});

test("a sync that throws counts as one sale still waiting and is retried with the backoff", async () => {
  const { scheduled, timers } = fakeTimers();
  const worker = createPendingOrderSync(async () => { throw new Error("boom"); }, timers);
  worker.start("c1"); await flush();
  expect(scheduled.map((entry) => entry.ms)).toEqual([2_000]);
});

test("a retry pending when the sync is triggered or stopped is cancelled", async () => {
  const { scheduled, cleared, timers } = fakeTimers();
  const worker = createPendingOrderSync(async () => ({ waiting: 1 }), timers);
  worker.start("c1"); await flush();
  expect(cleared).toEqual([]);
  worker.trigger(); await flush();
  expect(cleared).toEqual([1]);
  worker.stop();
  expect(cleared).toEqual([1, 2]);
  worker.stop();
  expect(cleared).toEqual([1, 2]);
  expect(scheduled).toHaveLength(2);
});

test("a retry timer that already fired is not cancelled again by a later stop", async () => {
  const { scheduled, cleared, timers } = fakeTimers();
  const waiting = [1, 0];
  const worker = createPendingOrderSync(async () => ({ waiting: waiting.shift() ?? 0 }), timers);
  worker.start("c1"); await flush();
  scheduled[0].run(); await flush();
  worker.stop();
  expect(cleared).toEqual([]);
});

test("the backoff restarts from the first delay after a successful sync", async () => {
  const { scheduled, timers } = fakeTimers();
  const waiting = [1, 1, 0, 1];
  const worker = createPendingOrderSync(async () => ({ waiting: waiting.shift() ?? 0 }), timers);
  worker.start("c1"); await flush();
  scheduled[0].run(); await flush();
  scheduled[1].run(); await flush();
  worker.trigger(); await flush();
  expect(scheduled.map((entry) => entry.ms)).toEqual([2_000, 4_000, 2_000]);
});

test("switching company during a sync discards its result and syncs the new company without reporting the old one", async () => {
  const releases: (() => void)[] = [];
  const calls: string[] = [];
  const synced: string[] = [];
  const worker = createPendingOrderSync((company) => { calls.push(company); return new Promise((resolve) => { releases.push(() => resolve({ waiting: 0 })); }); }, fakeTimers().timers, (company) => synced.push(company));
  worker.start("c1"); await flush();
  worker.start("c2"); await flush();
  releases[0](); await flush();
  releases[1](); await flush();
  expect(calls).toEqual(["c1", "c2"]);
  expect(synced).toEqual(["c2"]);
});

test("a trigger during a sync syncs once more and reports each finished sync", async () => {
  const releases: (() => void)[] = [];
  const synced: string[] = [];
  const worker = createPendingOrderSync(() => new Promise((resolve) => { releases.push(() => resolve({ waiting: 0 })); }), fakeTimers().timers, (company) => synced.push(company));
  worker.start("c1"); await flush();
  worker.trigger();
  releases[0](); await flush();
  releases[1](); await flush();
  expect(releases).toHaveLength(2);
  expect(synced).toEqual(["c1", "c1"]);
});
