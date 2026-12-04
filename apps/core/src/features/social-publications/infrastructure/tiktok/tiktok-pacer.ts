const maxPushMs = 120_000;

export type Pacer = Readonly<{
  /** Resolves true when the caller's slot comes, false when its signal aborts first (it then leaves the queue and takes no slot). */
  acquire: (signal: AbortSignal) => Promise<boolean>;
  /** After a 429: no call starts before `ms` from now (at most 120 s ahead). */
  delayNextSlot: (ms: number) => void;
  setInterval: (ms: number) => void;
}>;

type Waiter = Readonly<{ release: (granted: boolean) => void }>;

/** In-process pacing: one call may start every `intervalMs`, whatever the number of callers. Callers are served in order. */
export function createPacer(initialIntervalMs: number): Pacer {
  let intervalMs = initialIntervalMs;
  let nextSlotAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const queue: Waiter[] = [];

  function pump(): void {
    if (timer !== null) return;
    const waiter = queue[0];
    if (!waiter) return;
    const wait = nextSlotAt - Date.now();
    if (wait <= 0) {
      queue.shift();
      nextSlotAt = Date.now() + intervalMs;
      waiter.release(true);
      pump();
      return;
    }
    timer = setTimeout(() => { timer = null; pump(); }, wait);
  }

  return {
    acquire(signal) {
      if (signal.aborted) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        const waiter: Waiter = { release: (granted) => { signal.removeEventListener("abort", onAbort); resolve(granted); } };
        const onAbort = () => {
          const index = queue.indexOf(waiter);
          if (index >= 0) queue.splice(index, 1);
          waiter.release(false);
        };
        signal.addEventListener("abort", onAbort, { once: true });
        queue.push(waiter);
        pump();
      });
    },
    delayNextSlot(ms) {
      nextSlotAt = Math.max(nextSlotAt, Date.now() + Math.min(ms, maxPushMs));
      if (timer !== null) { clearTimeout(timer); timer = null; pump(); }
    },
    setInterval(ms) { intervalMs = ms; },
  };
}
