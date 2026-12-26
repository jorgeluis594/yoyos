import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { AppUpdateError } from "../domain/app-version";

const minimumMillisecondsBetweenChecks = 15 * 60_000;

export type DownloadNewerVersionInput = Readonly<{ lastCheckedAt: Date }>;
export type DownloadNewerVersionDependencies = Readonly<{
  clock: () => Date;
  download: () => Promise<Result<"downloaded" | "none", AppUpdateError>>;
}>;

/** Never restarts: what it downloads is used the next time the app is opened. */
export async function downloadNewerVersion(input: DownloadNewerVersionInput, deps: DownloadNewerVersionDependencies): Promise<Result<"downloaded" | "none" | "too_soon", AppUpdateError>> {
  if (deps.clock().getTime() - input.lastCheckedAt.getTime() < minimumMillisecondsBetweenChecks) return ok("too_soon");
  return deps.download();
}
