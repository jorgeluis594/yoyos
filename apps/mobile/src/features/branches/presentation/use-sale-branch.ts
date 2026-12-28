import { useCallback, useEffect, useState } from "react";
import { selectedBranch, useSignedInAccount } from "@mobile/composition/branches";
import { currentBranch, type BranchOption } from "@mobile/features/branches/domain/current-branch";
import { useWorkplaces } from "@mobile/features/branches/presentation/use-workplaces";
import { useCan } from "@mobile/features/users/ui-composition";

export type SaleBranchOption = BranchOption;

export type SaleBranch = Readonly<{
  /**
   * `off`: the business does not use branches. `loading` and `unavailable`: the places are not known yet. `none`: the person
   * sells nowhere. `branches`: there is a branch, or the person has to say which.
   */
  kind: "off" | "loading" | "unavailable" | "none" | "branches";
  branch: SaleBranchOption | null;
  options: readonly SaleBranchOption[];
  /** The branch of the sale is no longer the person's. */
  lost: boolean;
  /** The places are read and the person has no other branch to take. */
  stranded: boolean;
  /** Nothing can be sold until there is a branch, unless the feature is off. */
  ready: boolean;
  choose: (branchId: string) => void;
  /** Core refused the branch of the sale. */
  refuse: () => void;
  /** A new sale starts in the remembered branch again. */
  reset: () => void;
  /** Takes the branch a kept sale was made in, or the only one; with several and none of them kept, the person is asked. */
  review: (kept: string | undefined, refused: boolean) => string | undefined;
  retry: () => void;
}>;

/** The branch a sale is made in, and whether it was lost. `asked` is a sale whose branch only the person may say. */
type Held = Readonly<{ account: string; branch: SaleBranchOption | null; asked: boolean; lost: boolean }>;

/**
 * The branch «Nueva venta» sells in. It starts in the remembered one and from then on changes only when the person picks another:
 * a later read of the places never moves a sale in progress, nor takes back that its branch was lost.
 */
export function useSaleBranch(inSale: boolean): SaleBranch {
  const account = useSignedInAccount() ?? "";
  const everyBranch = useCan("branches.manage");
  const { state, refresh } = useWorkplaces();
  const places = state.status === "ready" ? state.workplaces : null;
  const enabled = places?.enabled ?? false;
  const sellsHere = places && enabled ? places.branches.filter((branch) => branch.sellsHere) : [];
  const options = sellsHere.map(({ id, name }) => ({ id, name }));
  const [remembered, setRemembered] = useState<Readonly<{ account: string; id: string | null }> | null>(null);
  const [held, setHeld] = useState<Held | null>(null);
  // Counts the resets: each one reads the remembered branch again.
  const [readings, setReadings] = useState(0);
  const known = remembered?.account === account ? remembered : null;
  const current = held?.account === account ? held : null;

  useEffect(() => {
    if (!account) return;
    let active = true;
    void selectedBranch.read(account).then((id) => { if (active) setRemembered({ account, id }); });
    return () => { active = false; };
  }, [account, readings]);

  // A remembered branch the person no longer sells in is forgotten.
  const stale = !!places && enabled && !!known?.id && !options.some((option) => option.id === known.id);
  useEffect(() => { if (stale) void selectedBranch.forget(account); }, [stale, account]);

  const gone = !!places && enabled && !!current?.branch && !options.some((option) => option.id === current.branch!.id);
  const only = options.length === 1 ? options[0]! : null;
  const rule = places ? currentBranch(places, known?.id ?? null, everyBranch) : null;
  const start = rule?.kind === "at" ? rule.branch : null;
  // Set while rendering, as React allows for state that follows what was just read.
  if (gone && !inSale) setHeld(null);
  else if (gone && !current!.lost) setHeld({ ...current!, lost: true });
  else if (known && !current?.branch && (current?.asked ? only : start)) setHeld({ account, branch: current?.asked ? only : start, asked: false, lost: false });

  const choose = (branchId: string) => {
    const picked = options.find((option) => option.id === branchId);
    if (!picked) return;
    setHeld({ account, branch: picked, asked: false, lost: false });
    setRemembered({ account, id: picked.id });
    void selectedBranch.save(account, picked.id);
  };
  const refuse = useCallback(() => {
    setHeld((value) => value && { ...value, lost: true });
    void refresh();
  }, [refresh]);
  const review = (kept: string | undefined, refused: boolean) => {
    const sellable = refused ? options.filter((option) => option.id !== kept) : options;
    const branch = sellable.find((option) => option.id === kept) ?? (sellable.length === 1 ? sellable[0]! : null);
    setHeld({ account, branch, asked: true, lost: false });
    if (refused) void refresh();
    return branch?.id;
  };
  // The branch answered elsewhere meanwhile, as while printing, is where the new sale starts.
  const reset = useCallback(() => {
    setHeld(null);
    setRemembered(null);
    setReadings((count) => count + 1);
  }, []);
  const retry = () => { void refresh(); };
  const shared = { options, choose, refuse, reset, review, retry };

  if (places && !enabled) return { ...shared, kind: "off", branch: null, lost: false, stranded: false, ready: true };
  const branch = current?.branch ? options.find((option) => option.id === current.branch!.id) ?? current.branch : null;
  // While the places are read again, or cannot be, a sale that already has its branch keeps it: core checks it on save.
  const kind = branch ? "branches" : !places ? (state.status === "failed" ? "unavailable" : "loading") : options.length === 0 ? "none" : "branches";
  const stranded = !!places && !options.some((option) => option.id !== branch?.id);
  return { ...shared, kind, branch, lost: current?.lost ?? false, stranded, ready: branch !== null };
}
