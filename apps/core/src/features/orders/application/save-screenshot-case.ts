import { log } from "@core/src/shared/infrastructure/logger";
import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { buildScreenshotCase, type BuildScreenshotCaseInput, type ScreenshotCase } from "@core/src/features/orders/domain/screenshot-case";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;

export type SaveScreenshotCaseInput = Omit<BuildScreenshotCaseInput, "taxonomyVersion" | "retentionDays"> & Readonly<{ companyId: string }>;
export type SaveScreenshotCaseDependencies = Readonly<{
  taxonomyVersion: () => string;
  retentionDays: number;
  /** `ON CONFLICT DO NOTHING`: a re-run after a crash keeps the first case. */
  insertScreenshotCase: (screenshotCase: ScreenshotCase) => Promise<Result<null, PersistenceError | InvalidStoredData>>;
}>;

/**
 * Keeps the screenshot read as a case, after the message committed. A failure is logged and never fails the message: the order change stands and the report misses one case.
 */
export async function saveScreenshotCase(input: SaveScreenshotCaseInput, deps: SaveScreenshotCaseDependencies): Promise<Result<null, PersistenceError | InvalidStoredData>> {
  try {
    const built = buildScreenshotCase({ ...input, taxonomyVersion: deps.taxonomyVersion(), retentionDays: deps.retentionDays });
    if (!built) return ok(null);
    const saved = await deps.insertScreenshotCase(built);
    if (!saved.success) log.error({ event: "screenshot_case_save_failed", companyId: input.companyId, messageId: input.messageId, errorCode: saved.error.code }, "screenshot_case_save_failed");
    return saved;
  } catch (cause) {
    log.error({ event: "screenshot_case_save_failed", companyId: input.companyId, messageId: input.messageId, errorCode: "UNEXPECTED", err: cause }, "screenshot_case_save_failed");
    return ok(null);
  }
}
