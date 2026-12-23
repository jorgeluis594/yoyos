import type { Result } from "@shared/result";

/** The two calls that issue one voucher of one order. The same ids go in every attempt, so a repeat answers the stored document. */
export type VoucherApi = Readonly<{
  preview: () => Promise<Result<Readonly<{ digest: string }>, Readonly<{ code: string; message: string }>>>;
  issue: (digest: string) => Promise<Result<unknown, Readonly<{ code: string; message: string }>>>;
}>;
export type VoucherOutcome = "issued" | "failed" | "unknown";

/** Answers after which the request may or may not have been carried out. */
const doubtful: readonly string[] = ["no_answer", "UNAVAILABLE", "UNREADABLE", "PERSISTENCE_UNAVAILABLE"];
const inDoubt = <T>(result: Result<T, Readonly<{ code: string; message: string }>>) => !result.success && doubtful.includes(result.error.code);

/** A call without an answer is repeated once. Only a lost issue leaves the voucher unknown: a lost preview issued nothing. */
export async function issueVoucher(api: VoucherApi): Promise<VoucherOutcome> {
  let preview = await api.preview();
  if (inDoubt(preview)) preview = await api.preview();
  if (!preview.success) return "failed";
  const { digest } = preview.data;
  const issued = await api.issue(digest);
  if (issued.success) return "issued";
  if (!inDoubt(issued)) return "failed";
  const repeated = await api.issue(digest);
  return repeated.success ? "issued" : inDoubt(repeated) ? "unknown" : "failed";
}
