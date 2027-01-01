import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { salesTimeZone } from "@shared/orders-date";
import type { CompanyId } from "@shared/identity";
import { messageMonth } from "@core/src/features/messaging-connection/domain/message-count";
import type { MessageStatus } from "@core/src/features/messaging-connection/domain/message-status";
import type { CompanyTransaction } from "@core/src/features/messaging-connection/application/connection-access";
import type { PersistenceError } from "@core/src/features/messaging-connection/application/errors";
import { giveBackMessage, type GiveBackDependencies } from "@core/src/features/messaging-connection/application/count-messages";

type Failure = Readonly<{ code: string; message: string }>;

/** Why a message the provider had accepted did not arrive. */
export type FailedReason = "window_closed" | "monthly_limit" | "refused";

/**
 * Applies a status to the stored message, inside the caller's transaction. `failed` is called only for a message that changes to not
 * sent, once, with when its send started. `not_ready`: the send is not settled yet.
 */
export type ApplyMessageStatus = (status: MessageStatus, failed: (startedAt: Date) => Promise<Result<FailedReason, Failure>>) =>
  Promise<Result<"applied" | "ignored" | "not_ready", Failure>>;

export type RecordMessageStatusDependencies = GiveBackDependencies & Readonly<{
  findNumberTimeZone: (externalNumberId: string) => Promise<Result<string | null, PersistenceError>>;
  applyStatus: ApplyMessageStatus;
  transaction: CompanyTransaction;
}>;

/** One status of a message of the company. An error asks the provider to send it again. */
export async function recordMessageStatus(input: Readonly<{ companyId: CompanyId; status: MessageStatus }>, deps: RecordMessageStatusDependencies):
Promise<Result<null, Failure>> {
  const { companyId, status } = input;
  const recorded = await deps.transaction(companyId, () => deps.applyStatus(status, async (startedAt) => {
    const zone = await deps.findNumberTimeZone(status.externalNumberId);
    if (!zone.success) return zone;
    const counted = { externalNumberId: status.externalNumberId, month: messageMonth(startedAt, zone.data ?? salesTimeZone) };
    const failure = status.kind === "failed" ? status.failure : "other";
    const given = await giveBackMessage({ companyId, counted, unpaid: failure === "payment" }, deps);
    if (!given.success) return given;
    if (failure === "window_closed") return ok("window_closed");
    return ok(failure === "payment" && given.data.stopped ? "monthly_limit" : "refused");
  }));
  if (!recorded.success) return recorded;
  deps.log("info", "provider_message_status", { companyId, reference: status.reference, status: status.kind,
    providerErrorCode: status.kind === "failed" ? status.providerErrorCode : undefined, applied: recorded.data === "applied" });
  return recorded.data === "not_ready" ? err({ code: "MESSAGE_NOT_SETTLED", message: "The send is not settled yet." }) : ok(null);
}
