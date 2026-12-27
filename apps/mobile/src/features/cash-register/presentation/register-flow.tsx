import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { ClosedShift } from "../domain/register";

type Final = Readonly<{ branchId: string | null; shift: ClosedShift }>;
type Flow = Readonly<{
  /** The shift just closed here: its summary stays until the person leaves «Caja». */
  final: Final | null;
  notice: string | null;
  setFinal: (final: Final | null) => void;
  setNotice: (notice: string | null) => void;
}>;

const Context = createContext<Flow | null>(null);

/** What «Caja» and the closing screen tell each other; it lives while the person is in «Caja». */
export function RegisterFlowProvider({ children }: { children: ReactNode }) {
  const [final, setFinal] = useState<Final | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const value = useMemo(() => ({ final, notice, setFinal, setNotice }), [final, notice]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useRegisterFlow(): Flow {
  const value = useContext(Context);
  if (!value) throw new Error("RegisterFlowProvider is required");
  return value;
}
