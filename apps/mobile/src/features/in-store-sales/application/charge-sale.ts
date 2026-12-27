import type { SaleVoucher, ChargedSale } from "@shared/in-store-sale";
import type { VoucherOutcome } from "@shared/in-store-charge";
import type { Result } from "@shared/result";
import type { ChargeAccess, KeptCharge, KeptRead } from "@mobile/features/in-store-sales/domain/kept-charge";
import type { SaleRead, Sending, SettledCharge, VoucherRequested } from "@mobile/features/in-store-sales/domain/settled-charge";

/** Initial values, adjustable: how long a sale is looked for after its sending ended, and how often. */
export const verificationMs = 10_000;
export const verificationStepMs = 2_000;

export type ChargeDependencies = Readonly<{
  isOnline: () => Promise<boolean>;
  /** Fails when the phone cannot be read: there may be a charge kept. */
  readKept: (access: ChargeAccess) => Promise<Result<KeptRead | null>>;
  /** `false`: the phone could not keep it, so nothing may be sent. */
  keep: (access: ChargeAccess, charge: KeptCharge) => Promise<boolean>;
  /** Deletes the kept charge only while it is still the one of `orderId`. */
  forget: (access: ChargeAccess, orderId: string) => Promise<void>;
  send: (charge: KeptCharge) => Promise<Sending>;
  readSale: (orderId: string) => Promise<SaleRead>;
  requestVoucher: (orderId: string, documentId: string, voucher: Exclude<SaleVoucher, { kind: "none" }>, customerName: string) => Promise<VoucherRequested | "lost">;
  clock: () => number;
  wait: (ms: number) => Promise<void>;
  /** When the app last came back from the background, which starts the verification over; `null` if it never did. */
  returnedAt: () => number | null;
}>;

export type ChargeProgress = Readonly<{
  /** The charge is on the phone: from here on there is something to verify. */
  onKept?: (kept: KeptRead) => void;
  /** The answer was lost: the sale is being looked for. */
  onVerifying?: () => void;
  /** The sale is recorded and its voucher is about to be requested. */
  onIssuing?: (sale: ChargedSale) => void;
  /** A charge kept from before, thought not to be a sale, turns out recorded: it is not the one being charged. */
  onEarlierRecorded?: (sale: ChargedSale) => void;
  /** The person left: nothing more is asked and what is kept stays. */
  signal?: AbortSignal | undefined;
}>;

const abandoned: SettledCharge = { kind: "unverified", reason: "no_answer" };

/** The voucher is requested with the kept id, once more when its answer is lost. */
async function issue(deps: ChargeDependencies, orderId: string, charge: KeptCharge): Promise<VoucherOutcome> {
  const { voucher, customerName } = charge.sent;
  if (voucher.kind === "none") return "unknown";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const outcome = await deps.requestVoucher(orderId, charge.attempt.documentId, voucher, customerName);
    if (outcome !== "lost") return outcome;
  }
  return "unknown";
}

/** A recorded sale: its voucher, then nothing of it stays on the phone. */
export async function finishCharge(deps: ChargeDependencies, access: ChargeAccess, sale: ChargedSale, kept: KeptRead, progress: ChargeProgress = {}): Promise<SettledCharge> {
  let voucher: VoucherOutcome | "none" = "none";
  if (kept.voucher !== "none") {
    progress.onIssuing?.(sale);
    // Without its parts the voucher cannot be asked again: nobody knows how it ended.
    voucher = kept.charge ? await issue(deps, sale.orderId, kept.charge) : "unknown";
  }
  // Left meanwhile, nobody saw how it ended: it stays to be reviewed.
  if (progress.signal?.aborted) return abandoned;
  await deps.forget(access, kept.orderId);
  return { kind: "recorded", sale, voucher };
}

/**
 * Looks for a sale until it is found or the time after its sending ends. Only «not found» in the last read says it was not
 * recorded.
 */
export async function verifyCharge(deps: ChargeDependencies, access: ChargeAccess, kept: KeptRead, progress: ChargeProgress = {}): Promise<SettledCharge> {
  const ended = deps.clock();
  for (;;) {
    if (progress.signal?.aborted) return abandoned;
    const read = await deps.readSale(kept.orderId);
    if (progress.signal?.aborted) return abandoned;
    if (read.kind === "found") return finishCharge(deps, access, read.sale, kept, progress);
    const deadline = Math.max(ended, deps.returnedAt() ?? ended) + verificationMs;
    if (deps.clock() >= deadline) return read.kind === "missing" ? { kind: "not_recorded" } : { kind: "unverified", reason: read.reason };
    await deps.wait(Math.min(verificationStepMs, deadline - deps.clock()));
  }
}

const keptOf = (charge: KeptCharge): KeptRead => ({ orderId: charge.attempt.orderId, voucher: charge.sent.voucher.kind, charge });

/** Keeps the charge, sends it and settles it: no charge is lost and none is repeated. */
export async function chargeSale(input: KeptCharge, access: ChargeAccess, deps: ChargeDependencies, progress: ChargeProgress = {}): Promise<SettledCharge> {
  if (!await deps.isOnline()) return { kind: "not_sent" };
  const stored = await deps.readKept(access);
  if (!stored.success) return { kind: "cannot_keep" };
  const earlier = stored.data;
  // A sale discarded while it could not be read is still kept: it is settled before this one takes its place.
  if (earlier && earlier.orderId !== input.attempt.orderId) {
    const old = await deps.readSale(earlier.orderId);
    if (old.kind === "unreadable") return { kind: "not_sent" };
    if (old.kind === "found") {
      progress.onEarlierRecorded?.(old.sale);
      // Without `progress`: its voucher and its end do not touch the sale on screen.
      await finishCharge(deps, access, old.sale, earlier);
    }
  }
  // A charge of these ids still kept means that an earlier sending of them had no answer: a refusal would have deleted it.
  const unanswered = earlier?.orderId === input.attempt.orderId;
  if (progress.signal?.aborted) return abandoned;
  if (!await deps.keep(access, input)) return { kind: "cannot_keep" };
  const kept = keptOf(input);
  progress.onKept?.(kept);
  if (progress.signal?.aborted) return abandoned;
  const sending = await deps.send(input);
  if (progress.signal?.aborted) return abandoned;
  if (sending.kind === "recorded") return finishCharge(deps, access, sending.sale, kept, progress);
  if (sending.kind === "refused") {
    if (unanswered) {
      const read = await deps.readSale(kept.orderId);
      if (progress.signal?.aborted) return abandoned;
      if (read.kind === "found") return finishCharge(deps, access, read.sale, kept, progress);
      if (read.kind === "unreadable") return { kind: "unverified", reason: read.reason };
    }
    await deps.forget(access, kept.orderId);
    return { kind: "refused", error: sending.error };
  }
  progress.onVerifying?.();
  return verifyCharge(deps, access, kept, progress);
}
