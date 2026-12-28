import { useCallback, useRef, useState } from "react";
import { readCurrentBranch, useSignedInAccount } from "@mobile/composition/branches";
import { storePrinter, type PrinterSelection, type StorePrinterState } from "@mobile/features/printing/composition";
import { useCan } from "@mobile/features/users/ui-composition";

type BranchOption = Readonly<{ id: string; name: string }>;
export type StorePrinterView =
  | Readonly<{ status: "loading" }>
  /** Several branches and none remembered: nobody is assumed to be in one. */
  | Readonly<{ status: "asking-branch"; options: readonly BranchOption[] }>
  | Readonly<{ status: "no-branch" }>
  /** Never shown as a store without a printer. */
  | Readonly<{ status: "failed" }>
  | Readonly<{ status: "ready"; branch: BranchOption | null; options: readonly BranchOption[]; printer: PrinterSelection | null }>;

/**
 * The printer of the branch where the person is, or of the one picked here. Picking one is not remembered: it moves neither
 * «Nueva venta» nor the next print.
 */
export function useStorePrinter() {
  const account = useSignedInAccount();
  const everyBranch = useCan("branches.manage");
  const [view, setView] = useState<StorePrinterView>({ status: "loading" });
  const picked = useRef<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    if (!account) return;
    const request = ++latest.current;
    const show = (next: StorePrinterView) => { if (latest.current === request) setView(next); };
    show({ status: "loading" });
    const current = await readCurrentBranch({ account, everyBranch });
    if (!current.success) return show({ status: "failed" });
    const where = current.data;
    if (where.kind === "none") return show({ status: "no-branch" });
    const options = where.kind === "off" ? [] : where.options;
    const branch = options.find((option) => option.id === picked.current) ?? (where.kind === "at" ? where.branch : null);
    if (where.kind === "ask" && !branch) return show({ status: "asking-branch", options });
    const read = await storePrinter.read(branch?.id ?? null);
    show(read.success ? { status: "ready", branch: read.data.branch, options, printer: read.data.printer } : { status: "failed" });
  }, [account, everyBranch]);

  const reload = useCallback(() => { void load().catch(() => setView({ status: "failed" })); }, [load]);
  const pickBranch = (branchId: string) => {
    picked.current = branchId;
    reload();
  };
  const saved = (state: StorePrinterState) => {
    latest.current++;
    setView((shown) => shown.status === "ready" ? { ...shown, branch: state.branch, printer: state.printer } : shown);
  };

  return { view, reload, pickBranch, saved };
}
