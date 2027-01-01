import { salesTimeZone } from "@shared/orders-date";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { GrantedAccess, MessagingConnectionId, PhoneNumber, SealedAccess } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { CompanyTransaction, ConnectionAccess, ConnectionLog } from "@core/src/features/messaging-connection/application/connection-access";
import type { NumberTaken, PersistenceError, TokenSealUnavailable } from "@core/src/features/messaging-connection/application/errors";
import type { MessagingDelivery, MessagingProvider, MessagingProviderError } from "@core/src/features/messaging-connection/application/messaging-provider";

export type ConnectMessagingNumberInput = Readonly<{ code: string; externalAccountId: string; externalNumberId: string }>;
export type ConnectMessagingNumberError =
  | NumberTaken
  | Readonly<{ code: "NUMBER_NOT_ELIGIBLE"; message: string }>
  | MessagingProviderError
  | TokenSealUnavailable
  | PersistenceError;
export type NewMessagingConnection = Readonly<{
  id: MessagingConnectionId; phoneNumber: PhoneNumber; externalAccountId: string; externalNumberId: string; access: SealedAccess; connectedAt: Date;
  /** The account's, for the monthly count; `null` when the provider did not tell it. */
  timeZone: string | null;
}>;
export type ConnectedMessagingNumber = Readonly<{ connectionId: MessagingConnectionId; phoneNumber: PhoneNumber; connectedAt: Date }>;

export type ConnectMessagingNumberDependencies = Readonly<MessagingProvider & Pick<MessagingDelivery, "readAccountTimeZone"> & {
  clock: () => Date;
  newId: () => MessagingConnectionId;
  sealAccess: (access: GrantedAccess) => Result<SealedAccess, TokenSealUnavailable>;
  transaction: CompanyTransaction;
  /** Also removes this attempt's mark, not one a later attempt left. */
  saveConnection: (connection: NewMessagingConnection, markId: NumberMarkId) => Promise<Result<null, NumberTaken | PersistenceError>>;
  /** Leaves the mark that a number is being connected: its notices are asked again until the connection is saved. */
  markConnecting: (mark: Readonly<{ externalNumberId: string; at: Date }>) => Promise<Result<NumberMarkId, PersistenceError>>;
  clearConnecting: (markId: NumberMarkId) => Promise<Result<null, PersistenceError>>;
  log: ConnectionLog;
}>;

export type NumberMarkId = string & { readonly __brand: "NumberMarkId" };

type Stage = "mark" | "exchange" | "number" | "seal" | "subscribe" | "persist";

/** Finishes the signup: trades the code for the access, checks the number at the provider, seals, subscribes to notices and saves. */
export async function connectMessagingNumber(
  input: ConnectMessagingNumberInput,
  access: ConnectionAccess,
  deps: ConnectMessagingNumberDependencies,
): Promise<Result<ConnectedMessagingNumber, ConnectMessagingNumberError>> {
  // Taken before calling the provider: a notice's time is compared with it.
  const connectedAt = deps.clock();
  const base = { companyId: access.companyId, userId: access.userId };
  const durationMs = () => deps.clock().getTime() - connectedAt.getTime();
  const failed = <E extends MessagingProviderError | TokenSealUnavailable | PersistenceError>(stage: Stage, error: E) => {
    deps.log("error", "messaging_connection_connect_failed",
      { ...base, stage, errorCode: error.code, providerErrorCode: "providerErrorCode" in error ? error.providerErrorCode : undefined, durationMs: durationMs() });
    return err(error);
  };

  // Before calling the provider, so the mark exists before it is asked to send notices.
  const mark = await deps.markConnecting({ externalNumberId: input.externalNumberId, at: connectedAt });
  if (!mark.success) return failed("mark", mark.error);
  const markId = mark.data;
  let saved = false;
  try {
    const finished = await finish();
    saved = finished.success;
    return finished;
  } finally {
    // Saving removes the mark itself. One that cannot be removed stops counting on its own.
    if (!saved) {
      const cleared = await deps.clearConnecting(markId);
      if (!cleared.success) deps.log("warn", "messaging_connection_mark_left", { ...base, errorCode: cleared.error.code });
    }
  }

  async function finish(): Promise<Result<ConnectedMessagingNumber, ConnectMessagingNumberError>> {
    const exchanged = await deps.exchangeCode(input.code);
    if (!exchanged.success) return failed("exchange", exchanged.error);
    const granted = exchanged.data;

    const { externalAccountId, externalNumberId } = input;
    const number = await deps.readNumber({ externalAccountId, externalNumberId, accessToken: granted.accessToken });
    if (!number.success) return failed("number", number.error);
    if (number.data === null || !number.data.usedInBusinessApp) {
      deps.log("info", "messaging_connection_rejected", { ...base, reason: "number_not_eligible" });
      return err({ code: "NUMBER_NOT_ELIGIBLE", message: "The number cannot be connected." });
    }
    const { phoneNumber } = number.data;

    // Sealing goes before subscribing, so a wrong key leaves nothing more at the provider.
    const sealed = deps.sealAccess(granted);
    if (!sealed.success) return failed("seal", sealed.error);
    // Subscribing goes before saving, so that a connection without notices cannot exist.
    const subscribed = await deps.subscribeToNotices({ externalAccountId, accessToken: granted.accessToken });
    if (!subscribed.success) return failed("subscribe", subscribed.error);

    // Only for the monthly count, which has its own fallback and asks again before the first send: it never stops a connection.
    const zone = await deps.readAccountTimeZone({ externalAccountId, accessToken: granted.accessToken });

    const connectionId = deps.newId();
    const saved = await deps.transaction(access.companyId, () => deps.saveConnection(
      { id: connectionId, phoneNumber, externalAccountId, externalNumberId, access: sealed.data, connectedAt, timeZone: zone.success ? zone.data ?? salesTimeZone : null }, markId,
    ));
    if (!saved.success) {
      if (saved.error.code !== "NUMBER_TAKEN") return failed("persist", saved.error);
      deps.log("info", "messaging_connection_rejected", { ...base, reason: "number_taken" });
      return err(saved.error);
    }
    deps.log("info", "messaging_connection_connected", { ...base, connectionId, accessExpires: granted.accessExpiresAt !== null, durationMs: durationMs() });
    return ok({ connectionId, phoneNumber, connectedAt });
  }
}
