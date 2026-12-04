import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createPacer } from "@core/src/features/social-publications/infrastructure/tiktok/tiktok-pacer";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test("the pacer starts at most one call per interval across concurrent callers", async () => {
  const pacer = createPacer(250);
  const starts: number[] = [];
  const caller = async () => { for (let i = 0; i < 4; i += 1) { if (await pacer.acquire(new AbortController().signal)) starts.push(Date.now()); } };
  const done = Promise.all([caller(), caller()]);
  await vi.advanceTimersByTimeAsync(10_000);
  await done;
  expect(starts).toHaveLength(8);
  starts.slice(1).forEach((at, index) => expect(at - starts[index]!).toBeGreaterThanOrEqual(250));
});

test("the pacer moves its next slot after a 429, never more than 120 s ahead", async () => {
  const pacer = createPacer(250);
  await pacer.acquire(new AbortController().signal);
  const started = Date.now();
  pacer.delayNextSlot(5_000);
  let at = 0;
  const waiting = pacer.acquire(new AbortController().signal).then(() => { at = Date.now(); });
  await vi.advanceTimersByTimeAsync(4_999);
  expect(at).toBe(0);
  await vi.advanceTimersByTimeAsync(1);
  await waiting;
  expect(at - started).toBe(5_000);
  pacer.delayNextSlot(900_000);
  const far = pacer.acquire(new AbortController().signal).then(() => Date.now());
  await vi.advanceTimersByTimeAsync(120_000);
  expect((await far) - at).toBe(120_000);
});

test("a caller whose signal aborts leaves the queue without taking a slot", async () => {
  const pacer = createPacer(250);
  await pacer.acquire(new AbortController().signal);
  const controller = new AbortController();
  const leaving = pacer.acquire(controller.signal);
  const staying = pacer.acquire(new AbortController().signal);
  controller.abort();
  expect(await leaving).toBe(false);
  await vi.advanceTimersByTimeAsync(250);
  expect(await staying).toBe(true);
});

test("an already aborted signal never queues", async () => {
  const pacer = createPacer(250);
  expect(await pacer.acquire(AbortSignal.abort())).toBe(false);
});
