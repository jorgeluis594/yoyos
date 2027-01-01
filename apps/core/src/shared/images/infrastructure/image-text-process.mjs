// The OCR engine in a process of its own: whatever ends it, the process that asked goes on.
// Plain JavaScript because it runs without a loader, with no Node arguments and no environment.
import { createRequire } from "node:module";
import path from "node:path";
import { createWorker } from "tesseract.js";

const require = createRequire(import.meta.url);
// Installed files only: nothing is downloaded and no image leaves the server.
const langPath = path.join(path.dirname(require.resolve("@tesseract.js-data/spa/package.json")), "4.0.0_best_int");
const LSTM_ONLY = 1;
/** Page mode 11, scattered text: the default mode loses amounts written large and alone. */
const SCATTERED_TEXT = "11";

let engine;
async function start() {
  const worker = await createWorker("spa", LSTM_ONLY, { langPath, cacheMethod: "none", gzip: true, errorHandler: () => {} });
  await worker.setParameters({ tessedit_pageseg_mode: SCATTERED_TEXT });
  return worker;
}

process.on("message", async ({ id, image }) => {
  let worker;
  try {
    engine ??= start();
    worker = await engine;
  } catch {
    // An engine that did not start would fail every later photo: the next one gets a new process.
    process.exit(1);
  }
  try {
    const { data } = await worker.recognize(Buffer.from(image));
    process.send({ id, text: data.text });
  } catch {
    process.send({ id, failed: true });
  }
});
process.on("disconnect", () => process.exit(0));
