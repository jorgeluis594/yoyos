import { z } from "zod";

type Env = Readonly<Record<string, string | undefined>>;
export type ScreenshotCaseSettings = Readonly<{ retentionDays: number; deleteBatch: number }>;

const settingsSchema = z.object({
  SCREENSHOT_CASE_RETENTION_DAYS: z.coerce.number().int().min(1).default(90),
  SCREENSHOT_CASE_DELETE_BATCH: z.coerce.number().int().min(1).default(500),
});

/** Invalid values throw; the orders composition reads them once at module load, so they fail startup. Empty values count as unset. */
export function readScreenshotCaseSettings(env: Env): ScreenshotCaseSettings {
  const config = settingsSchema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "")));
  return { retentionDays: config.SCREENSHOT_CASE_RETENTION_DAYS, deleteBatch: config.SCREENSHOT_CASE_DELETE_BATCH };
}
