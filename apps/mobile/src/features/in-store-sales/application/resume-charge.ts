import type { ChargeAccess, KeptCharge, KeptRead } from "@mobile/features/in-store-sales/domain/kept-charge";
import type { SettledCharge } from "@mobile/features/in-store-sales/domain/settled-charge";
import { finishCharge, verifyCharge, type ChargeDependencies, type ChargeProgress } from "./charge-sale";

export type ResumedCharge = Readonly<{ kept: KeptRead; settled: SettledCharge }>;

/** On opening the sale: the kept charge is looked for before anything else is sold. `null` when there is none. */
export async function resumeCharge(access: ChargeAccess, deps: ChargeDependencies,
  progress: ChargeProgress & Readonly<{ onKept?: (kept: KeptRead) => void }> = {}): Promise<ResumedCharge | null> {
  // A phone that cannot be read opens the sale: charging reads it again before anything is sent.
  const stored = await deps.readKept(access);
  if (!stored.success || !stored.data) return null;
  const kept = stored.data;
  progress.onKept?.(kept);
  const settled = await verifyCharge(deps, access, kept, progress);
  // A sale whose parts cannot be read and was not recorded has nothing left to show.
  if (settled.kind === "not_recorded" && !kept.charge) await deps.forget(access, kept.orderId);
  return { kept, settled };
}

export type DiscardedCharge =
  /** Nothing is kept: the sale can be thrown away. */
  | Readonly<{ kind: "discarded" }>
  /** It could not be read: the sale leaves the screen and the charge stays to be reviewed. */
  | Readonly<{ kind: "kept" }>
  | Readonly<{ kind: "recorded"; charge: KeptCharge | null; kept: KeptRead; settled: Extract<SettledCharge, { kind: "recorded" }> }>;

/** **Descartar venta**: a kept charge is looked for once more and deleted only when the sale does not exist. */
export async function discardCharge(access: ChargeAccess, deps: ChargeDependencies, progress: ChargeProgress = {}): Promise<DiscardedCharge> {
  const stored = await deps.readKept(access);
  if (!stored.success) return { kind: "kept" };
  const kept = stored.data;
  if (!kept) return { kind: "discarded" };
  if (!await deps.isOnline()) return { kind: "kept" };
  const read = await deps.readSale(kept.orderId);
  // Left while it was read: whatever the answer, nobody would see it.
  if (progress.signal?.aborted || read.kind === "unreadable") return { kind: "kept" };
  if (read.kind === "missing") {
    await deps.forget(access, kept.orderId);
    return { kind: "discarded" };
  }
  const settled = await finishCharge(deps, access, read.sale, kept, progress);
  return settled.kind === "recorded" ? { kind: "recorded", charge: kept.charge, kept, settled } : { kind: "kept" };
}
