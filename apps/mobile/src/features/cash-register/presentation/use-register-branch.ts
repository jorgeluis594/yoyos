import { useSaleBranch } from "@mobile/features/branches/sale-ui-composition";
import { useWorkplaces } from "@mobile/features/branches/ui-composition";

/**
 * The branch of «Caja». Opened from Inicio it is the one «Nueva venta» remembers and can be changed; opened from a sale
 * (`fixedId`) it is that sale's and cannot.
 */
export function useRegisterBranch(fixedId: string | null) {
  const sale = useSaleBranch(false);
  const { state } = useWorkplaces();
  if (fixedId) {
    const found = state.status === "ready" ? state.workplaces.branches.find((branch) => branch.id === fixedId) : undefined;
    return { sale: null, ready: true, branchId: fixedId, name: found?.name ?? null } as const;
  }
  return { sale, ready: sale.kind === "off" || sale.branch !== null, branchId: sale.branch?.id ?? null, name: sale.branch?.name ?? null } as const;
}
