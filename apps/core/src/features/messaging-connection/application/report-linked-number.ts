import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { PhoneNumber } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { LinkedNumberResult } from "@core/src/features/messaging-connection/domain/number-connection";
import type { ConnectionAccess, ConnectionLog } from "@core/src/features/messaging-connection/application/connection-access";
import type { PersistenceError } from "@core/src/features/messaging-connection/application/errors";

export type ReportLinkedNumberInput = Readonly<{ accountId: string; phoneNumber: PhoneNumber }>;
export type ReportLinkedNumberDependencies = Readonly<{
  clock: () => Date;
  findConnectedNumberCompany: (phoneNumber: PhoneNumber) => Promise<Result<CompanyId | null, PersistenceError>>;
  saveLinkedNumber: (linked: ReportLinkedNumberInput & Readonly<{ reportedAt: Date }>) => Promise<Result<null, PersistenceError>>;
  log: ConnectionLog;
}>;

/**
 * The app reports the number of the phone it linked and learns whether it receives through the official connection.
 * It works without the feature: another business may have the number, and it must be known before connecting.
 * The pair is always saved, in the reporting company, so that what its phone already received stops being held. Another business is not named.
 */
export async function reportLinkedNumber(
  input: ReportLinkedNumberInput, access: ConnectionAccess, deps: ReportLinkedNumberDependencies,
): Promise<Result<LinkedNumberResult, PersistenceError>> {
  const failed = (failure: Readonly<{ success: false; error: PersistenceError }>) => {
    deps.log("error", "linked_number_report_failed", { companyId: access.companyId, errorCode: failure.error.code });
    return failure;
  };
  const holder = await deps.findConnectedNumberCompany(input.phoneNumber);
  if (!holder.success) return failed(holder);
  const result: LinkedNumberResult = holder.data === null ? "free" : holder.data === access.companyId ? "connected_here" : "connected_elsewhere";
  const saved = await deps.saveLinkedNumber({ ...input, reportedAt: deps.clock() });
  if (!saved.success) return failed(saved);
  deps.log("info", "linked_number_reported", { companyId: access.companyId, result });
  return ok(result);
}
