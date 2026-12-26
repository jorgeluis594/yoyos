import type { Workplaces } from "@core/src/features/branches/domain/workplaces";

export type SaleBranchOption = Readonly<{ id: string; name: string }>;

/**
 * What a screen that sells knows about the branch of the person: the feature is off, the places could not be read, they have none,
 * or their branches with the one to start in (`null` until they say which).
 */
export type SaleBranchChoice =
  | Readonly<{ kind: "off" }> | Readonly<{ kind: "unavailable" }> | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "branches"; userId: string; options: readonly SaleBranchOption[]; chosenId: string | null }>;

/** One cookie per account, so two people who share a browser keep their own branch. */
const cookieName = (userId: string) => `yoyos_branch_${encodeURIComponent(userId)}`;
const oneYear = 60 * 60 * 24 * 365;

export function readRememberedBranch(cookieHeader: string | null, userId: string): string | null {
  const prefix = `${cookieName(userId)}=`;
  const found = cookieHeader?.split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix));
  return found ? found.slice(prefix.length) || null : null;
}

export function rememberBranch(userId: string, branchId: string): void {
  document.cookie = `${cookieName(userId)}=${branchId}; Path=/; Max-Age=${oneYear}; SameSite=Lax`;
}

/** The remembered branch while they still sell there; else their only one, or the main one for who has every branch; else they are asked. */
export function chooseSaleBranch(userId: string, remembered: string | null,
  { enabled, sellsIn, everyBranch, main }: Pick<Workplaces, "enabled" | "sellsIn" | "everyBranch" | "main">): SaleBranchChoice {
  if (!enabled) return { kind: "off" };
  if (sellsIn.length === 0) return { kind: "none" };
  const chosen = sellsIn.find((branch) => branch.id === remembered) ?? (sellsIn.length === 1 ? sellsIn[0] : everyBranch ? main : null);
  return { kind: "branches", userId, options: sellsIn.map(({ id, name }) => ({ id, name })), chosenId: chosen?.id ?? null };
}
