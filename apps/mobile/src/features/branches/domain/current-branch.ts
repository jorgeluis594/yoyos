/** The fields of where a person works that the rule of the current branch uses. */
export type Workplaces = Readonly<{
  enabled: boolean;
  branches: readonly Readonly<{ id: string; name: string; isMain: boolean; sellsHere: boolean }>[];
}>;
export type BranchOption = Readonly<{ id: string; name: string }>;
export type CurrentBranch =
  | Readonly<{ kind: "off" }>
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "ask"; options: readonly BranchOption[] }>
  | Readonly<{ kind: "at"; branch: BranchOption; options: readonly BranchOption[] }>;

/** Remembered, else the only one, else the main one for who has every branch, else ask. */
export function currentBranch(places: Workplaces, rememberedId: string | null, everyBranch: boolean): CurrentBranch {
  if (!places.enabled) return { kind: "off" };
  const sellsHere = places.branches.filter((branch) => branch.sellsHere);
  if (!sellsHere.length) return { kind: "none" };
  const options = sellsHere.map(({ id, name }) => ({ id, name }));
  const main = everyBranch ? sellsHere.find((branch) => branch.isMain) : undefined;
  const branch = options.find((option) => option.id === rememberedId)
    ?? (options.length === 1 ? options[0] : options.find((option) => option.id === main?.id));
  return branch ? { kind: "at", branch, options } : { kind: "ask", options };
}
