import { err, ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import { currentBranch, type CurrentBranch, type Workplaces } from "@mobile/features/branches/domain/current-branch";

export type CurrentBranchAccess = Readonly<{ account: string; everyBranch: boolean }>;
export type PlacesUnreadable = Readonly<{ code: "PLACES_UNREADABLE"; message: string }>;
export type ReadCurrentBranchDependencies = Readonly<{
  /** A fresh read: a failure is answered even when an older answer is on screen. */
  readPlaces: (account: string) => Promise<Result<Workplaces, AppError>>;
  readRemembered: (account: string) => Promise<string | null>;
  forgetRemembered: (account: string) => Promise<void>;
}>;

/** The branch where the person is, by the same rule «Nueva venta» uses. */
export async function readCurrentBranch(
  { account, everyBranch }: CurrentBranchAccess,
  { readPlaces, readRemembered, forgetRemembered }: ReadCurrentBranchDependencies,
): Promise<Result<CurrentBranch, PlacesUnreadable>> {
  const [places, remembered] = await Promise.all([readPlaces(account), readRemembered(account)]);
  if (!places.success) return err({ code: "PLACES_UNREADABLE", message: places.error.message });
  const { enabled, branches } = places.data;
  if (enabled && remembered && !branches.some((branch) => branch.sellsHere && branch.id === remembered)) await forgetRemembered(account);
  return ok(currentBranch(places.data, remembered, everyBranch));
}
