/** Confirmed codes are looked up one at a time, in the order they were scanned; `pending` hears how many are left. */
export function createScanQueue<T>(lookUp: (code: string) => Promise<T>, apply: (code: string, found: T) => void, pending: (count: number) => void) {
  let last: Promise<void> = Promise.resolve();
  let count = 0;
  return (code: string) => {
    pending(++count);
    last = last.then(async () => { apply(code, await lookUp(code)); }).catch(() => {}).finally(() => pending(--count));
  };
}
