// Runs the real OCR process with an engine that cannot start.
import { createRequire } from "node:module";

const threads = createRequire(import.meta.url)("node:worker_threads");
threads.Worker = class {
  constructor() {
    throw new Error("The engine cannot start");
  }
};
await import("../image-text-process.mjs");
