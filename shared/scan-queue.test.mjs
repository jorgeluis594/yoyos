import assert from "node:assert/strict";
import test from "node:test";
import { createScanQueue } from "./scan-queue.ts";

test("codes are looked up one at a time and applied in order", async () => {
  const release = new Map();
  const applied = [];
  const pending = [];
  const enqueue = createScanQueue((code) => new Promise((resolve) => release.set(code, () => resolve(code))),
    (code) => applied.push(code), (count) => pending.push(count));
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  enqueue("a");
  enqueue("b");
  await settle();
  assert.deepEqual([...release.keys()], ["a"]);
  release.get("a")();
  await settle();
  release.get("b")();
  await settle();
  assert.deepEqual([applied, pending], [["a", "b"], [1, 2, 1, 0]]);
});
