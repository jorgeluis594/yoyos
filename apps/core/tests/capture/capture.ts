import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "@playwright/test";

// Screenshots of web screens and states for reviews and pull requests, taken on the E2E server with test data.
// The mobile app is captured on the Android emulator instead (apps/mobile/scripts/emulator.sh).
// A capture file is `tests/capture/<topic>.capture.ts`; run it with `sh scripts/run-tests.sh capture [file]`.
// It prepares its data like an E2E spec (fixtures.ts, the helpers of the specs, startFakeS3) and calls `shot`.

const directory = resolve(process.env.CAPTURE_DIR ?? "test-results/capture");

export const desktop = { width: 1280, height: 900 };
export const phone = { width: 390, height: 844 };

/** Saves `<name>.png` in `CAPTURE_DIR` (default `test-results/capture`). Name it `<platform>-<screen>-<state>`. */
export async function shot(page: Page, name: string, options: { fullPage?: boolean } = {}) {
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: `${directory}/${name}.png`, animations: "disabled", fullPage: options.fullPage ?? false });
}
