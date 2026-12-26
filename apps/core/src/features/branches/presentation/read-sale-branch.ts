import { branches, type WorkplaceAccess } from "@core/src/features/branches/composition";
import { chooseSaleBranch, readRememberedBranch, type SaleBranchChoice } from "@core/src/features/branches/presentation/selected-branch-cookie";

/** For the loaders of the screens that sell: the branch to start in, read from the person's cookie. A failed read never assumes one. */
export async function readSaleBranch(access: WorkplaceAccess, request: Request): Promise<SaleBranchChoice> {
  const workplaces = await branches.loadWorkplaces(access);
  if (!workplaces.success) return { kind: "unavailable" };
  return chooseSaleBranch(access.userId, readRememberedBranch(request.headers.get("cookie"), access.userId), workplaces.data);
}
