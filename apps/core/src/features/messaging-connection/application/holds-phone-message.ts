import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ConnectionAccess } from "@core/src/features/messaging-connection/application/connection-access";
import type { PersistenceError } from "@core/src/features/messaging-connection/application/errors";

/** The connected row, and whether the phone's account reported its number. */
export type PhoneHold = Readonly<{ connectedAt: Date; reported: boolean }>;
export type HoldsPhoneMessageDependencies = Readonly<{ findPhoneHold: (accountId: string) => Promise<Result<PhoneHold | null, PersistenceError>> }>;

/**
 * Whether a phone message waits: its number is unknown while the business is connected, so it could be the connected one.
 * What was sent before the connection is accepted.
 */
export async function holdsPhoneMessage(
  input: Readonly<{ accountId: string; sentAt: Date | null }>,
  access: Pick<ConnectionAccess, "companyId"> & Readonly<{ featureOn: boolean }>,
  deps: HoldsPhoneMessageDependencies,
): Promise<Result<boolean, PersistenceError>> {
  if (!access.featureOn) return ok(false);
  const found = await deps.findPhoneHold(input.accountId);
  if (!found.success) return found;
  const hold = found.data;
  return ok(hold !== null && !hold.reported && (input.sentAt === null || input.sentAt > hold.connectedAt));
}
