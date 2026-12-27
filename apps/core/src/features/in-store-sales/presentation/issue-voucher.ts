import type { VoucherOutcome } from "@shared/in-store-charge";
import { saleDocumentRefusal } from "@core/src/features/invoicing/client-composition";

/** The two requests that issue one voucher of one order. The same ids go in every attempt, so a repeat answers the stored document. */
export type VoucherApi = Readonly<{
  preview: () => Promise<Readonly<{ digest: string }>>;
  issue: (digest: string) => Promise<unknown>;
}>;

/** Answers after which the request may or may not have been carried out. */
const inDoubt = (error: unknown) => ["IN_DOUBT", "PERSISTENCE_UNAVAILABLE"].includes(saleDocumentRefusal(error).code);
const repeatedOnce = <T>(request: () => Promise<T>) => request().catch((error: unknown) => { if (!inDoubt(error)) throw error; return request(); });

/** A call without an answer is repeated once. Only a lost issue leaves the voucher unknown: a lost preview issued nothing. */
export async function issueVoucher(api: VoucherApi): Promise<VoucherOutcome> {
  let digest: string;
  try { ({ digest } = await repeatedOnce(api.preview)); } catch { return "failed"; }
  try { await repeatedOnce(() => api.issue(digest)); return "issued"; }
  catch (error) { return inDoubt(error) ? "unknown" : "failed"; }
}
