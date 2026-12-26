import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { AppUpdateError } from "../domain/app-version";

export type ApplyDownloadedUpdateDependencies = Readonly<{
  hasDownloadedUpdate: () => boolean;
  restart: () => Promise<Result<null, AppUpdateError>>;
}>;

/** On failure the app continues with the version it had. */
export async function applyDownloadedUpdate(deps: ApplyDownloadedUpdateDependencies): Promise<Result<"restarting" | "current", AppUpdateError>> {
  if (!deps.hasDownloadedUpdate()) return ok("current");
  const restarted = await deps.restart();
  return restarted.success ? ok("restarting") : restarted;
}
