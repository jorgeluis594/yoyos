import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { findChatAddress } from "@core/src/features/contacts";
import type { RecordCountNotice } from "@core/src/features/messaging-connection/application/count-messages";
import type { ConnectionLog } from "@core/src/features/messaging-connection/application/connection-access";
import { recordMessageStatus, type ApplyMessageStatus } from "@core/src/features/messaging-connection/application/record-message-status";
import { sendProviderMessage, type SendProviderMessageDependencies, type SendProviderMessageInput } from "@core/src/features/messaging-connection/application/send-provider-message";
import type { MessageStatus } from "@core/src/features/messaging-connection/domain/message-status";
import { openAccess } from "@core/src/features/messaging-connection/infrastructure/access-seal";
import { companyTransaction as transaction } from "@core/src/features/messaging-connection/infrastructure/company-transaction";
import { findNumberTimeZone, markNoticed, reserveMessage, resumeNumber, returnMessage, stopNumber } from "@core/src/features/messaging-connection/infrastructure/message-count-repository";
import * as repository from "@core/src/features/messaging-connection/infrastructure/messaging-connection-repository";
import { messagingConnectionEnv } from "@core/src/features/messaging-connection/infrastructure/messaging-connection-env";
import { readMetaEnv } from "@core/src/features/messaging-connection/infrastructure/meta/meta-env";
import { createMetaAccessOperations } from "@core/src/features/messaging-connection/infrastructure/meta/meta-messaging-provider";
import { log } from "@core/src/shared/infrastructure/logger";
import { requireNoActiveTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

// Apart from ./composition: the event handlers reach this, and the whole application reaches them. The provider settings are read at first use.
let operations: ReturnType<typeof createMetaAccessOperations> | undefined;
const provider = () => operations ??= createMetaAccessOperations(readMetaEnv(process.env));

const connectionLog: ConnectionLog = (level, event, fields) => log[level]({ event, ...fields }, event);

/** What the chat's contact gives the provider: the phone, or else its identifier of the person. */
async function findRecipient(chatId: string) {
  const found = await findChatAddress(chatId);
  if (!found.success) return err({ ...found.error, stage: "find_recipient" });
  const { phone, externalUserId } = found.data ?? { phone: null, externalUserId: null };
  if (phone !== null) return ok({ kind: "phone" as const, phone });
  return ok(externalUserId === null ? null : { kind: "person" as const, externalUserId });
}

const counting = (recordTeamNotice: RecordCountNotice) =>
  ({ returnMessage, stopNumber, recordTeamNotice, transaction, clock: () => new Date(), log: connectionLog });

/**
 * The only exit to the provider, whoever writes. The notices of the count belong to the team, so the composition that sends gives how they
 * are recorded. Runs with no transaction open.
 */
export function providerMessageSender(recordTeamNotice: RecordCountNotice) {
  const deps: SendProviderMessageDependencies = {
    ...counting(recordTeamNotice),
    findOpenConnection: repository.findOpenConnection,
    openAccess: (sealed) => openAccess(sealed, messagingConnectionEnv.tokenKey),
    findRecipient,
    saveTimeZone: repository.saveTimeZone,
    reserveMessage,
    markNoticed,
    resumeNumber,
    postMessage: (query) => provider().postMessage(query),
    readAccountTimeZone: (query) => provider().readAccountTimeZone(query),
  };
  return (input: SendProviderMessageInput, signal: AbortSignal) => {
    requireNoActiveTransaction();
    return withTenantIsolation(input.companyId, () => sendProviderMessage(input, signal, deps));
  };
}

/** What the provider told later about a message, in the company's context. */
export const providerStatusRecorder = (recordTeamNotice: RecordCountNotice, applyStatus: ApplyMessageStatus) =>
  (companyId: CompanyId, status: MessageStatus) =>
    recordMessageStatus({ companyId, status }, { ...counting(recordTeamNotice), findNumberTimeZone, applyStatus });

/** Whether the business has a connected number to send from. */
export const messagingConnectedState = (companyId: CompanyId) => withTenantIsolation(companyId, async () => {
  const found = await repository.findOpenConnection();
  return found.success ? ok(found.data !== null) : found;
});

/** Whether the business ever had a number: a connected or cut one, or one it disconnected itself. */
export const messagingHadNumber = (companyId: CompanyId) => withTenantIsolation(companyId, () => repository.findEverConnected());
