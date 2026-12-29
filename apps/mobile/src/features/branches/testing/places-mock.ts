import { useEffect, useState } from "react";
import { err, ok } from "@shared/functional";
import type { TransportError } from "@/shared/application/transport-error";
import type { WorkplacesResponse } from "@shared/contracts/branches";
import { readCurrentBranch, type CurrentBranchAccess } from "@mobile/features/branches/application/read-current-branch";
import type { WorkplacesState } from "@mobile/features/branches/presentation/workplaces-store";

const placeId = (n: number) => `00000000-0000-4000-8000-0000000000${n}`;
export const branchOf = (n: number, name: string, sellsHere = true, isMain = false) =>
  ({ id: placeId(n), name, isMain, sellsHere, warehouse: { id: placeId(n + 10), name } });
export const gamarra = branchOf(61, "Gamarra", true, true);
export const surco = branchOf(62, "Surco");

const off: WorkplacesState = { status: "ready", workplaces: { enabled: false, branches: [], warehouses: [] } };
let state: WorkplacesState = off;
const listeners = new Set<() => void>();
export const remembered = new Map<string, string>();
export const refreshPlaces = jest.fn(async () => {});

/** What the next read of the places answers; screens already open see it at once. */
export function setPlaces(next: WorkplacesState | readonly WorkplacesResponse["branches"][number][]): void {
  state = Array.isArray(next) ? { status: "ready", workplaces: { enabled: true, branches: [...next], warehouses: [] } } : next as WorkplacesState;
  listeners.forEach((listener) => listener());
}

export function resetPlaces(): void {
  setPlaces(off);
  remembered.clear();
  refreshPlaces.mockClear();
}

const readPlaces = async () => state.status === "ready" ? ok(state.workplaces)
  : err<TransportError>({ code: "NETWORK_ERROR", message: "offline" });

/** For `jest.mock` of `@mobile/composition/branches`: the account is fixed and the phone's memory is a map. */
export const branchesComposition = {
  useSignedInAccount: () => "company:seller",
  selectedBranch: {
    read: async (account: string) => remembered.get(account) ?? null,
    save: async (account: string, id: string) => { remembered.set(account, id); },
    forget: async (account: string) => { remembered.delete(account); },
  },
  readCurrentBranch: (access: CurrentBranchAccess) => readCurrentBranch(access, {
    readPlaces, readRemembered: branchesComposition.selectedBranch.read, forgetRemembered: branchesComposition.selectedBranch.forget,
  }),
};

/** For `jest.mock` of the places hook. */
export function useWorkplaces() {
  const [, render] = useState(0);
  useEffect(() => {
    const listener = () => render((value) => value + 1);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);
  return { state, refresh: refreshPlaces };
}
