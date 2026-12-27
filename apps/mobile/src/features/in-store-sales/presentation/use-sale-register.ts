import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { readRegister } from "@mobile/features/cash-register/ui-composition";

/** The register of the branch of the sale. A read that fails leaves it `unavailable`, never «closed». */
export type SaleRegister = Readonly<{ status: "loading" | "unavailable" | "closed" }> | Readonly<{ status: "open"; shiftId: string }>;

/** Read on opening the sale, on a change of branch, on returning to the app and on demand. */
export function useSaleRegister(branchId: string | null, ready: boolean, onBranchRefused: () => void) {
  const [held, setHeld] = useState<Readonly<{ branchId: string | null; register: SaleRegister }> | null>(null);
  const turn = useRef(0);
  const refused = useRef(onBranchRefused);
  useEffect(() => { refused.current = onBranchRefused; });

  const read = useCallback(async () => {
    if (!ready) return;
    const mine = ++turn.current;
    const answer = await readRegister(branchId);
    if (mine !== turn.current) return;
    const register: SaleRegister = !answer.success ? { status: "unavailable" }
      : answer.data.status === "open" ? { status: "open", shiftId: answer.data.shift.id } : { status: "closed" };
    setHeld({ branchId, register });
    if (!answer.success && answer.error.kind === "refused" && answer.error.refusal.code === "BRANCH_NOT_ALLOWED") refused.current();
  }, [branchId, ready]);

  useEffect(() => { void read(); }, [read]);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => { if (next === "active") void read(); });
    return () => subscription.remove();
  }, [read]);

  const register: SaleRegister = held && held.branchId === branchId ? held.register : { status: "loading" };
  return { register, readRegister: read };
}
