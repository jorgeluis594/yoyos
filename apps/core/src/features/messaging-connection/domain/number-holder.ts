import type { CompanyId } from "@shared/identity";
import type { MessagingConnectionId, PhoneNumber } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { NumberMark } from "@core/src/features/messaging-connection/domain/number-connection";

/** A connection row of the provider number a notice names: connected, or cut. */
export type NumberHolder = Readonly<{
  companyId: CompanyId; connectionId: MessagingConnectionId; status: "connected" | "disconnected";
  connectedAt: Date; disconnectedAt: Date | null; phoneNumber: PhoneNumber;
}>;

/** The connection rows and marks of a provider number, read together. */
export type NumberHolding = Readonly<{ rows: readonly NumberHolder[]; marks: readonly NumberMark[] }>;

export type HolderDecision =
  | Readonly<{ kind: "store"; holder: NumberHolder }>
  | Readonly<{ kind: "drop"; reason: "no_holder" | "held_by_another_business" }>
  /** The number is being connected: the provider has to send the message again. */
  | Readonly<{ kind: "retry" }>;

/** How long a `connecting` mark counts (initial value, adjustable): a process that died leaves it behind. */
export const connectingMarkMs = 10 * 60 * 1000;

/**
 * Who a message belongs to: the business that held the number when it was sent. Each cut row and each `ended` mark says
 * until when a business held it. History belongs to the connected business only, and never from the time of another one.
 */
export function holderAt(
  rows: readonly NumberHolder[], marks: readonly NumberMark[], message: Readonly<{ sentAt: Date; history: boolean }>, now: Date,
): HolderDecision {
  const endings = [
    ...rows.flatMap(({ companyId, disconnectedAt }) => disconnectedAt === null ? [] : [{ companyId, at: disconnectedAt }]),
    ...marks.filter((mark) => mark.kind === "ended"),
  ].filter(({ at }) => at >= message.sentAt).sort((left, right) => left.at.getTime() - right.at.getTime());
  const connected = rows.find((row) => row.status === "connected");
  const holder = message.history
    ? (endings.some(({ companyId }) => companyId !== connected?.companyId) ? undefined : connected)
    : endings[0] ? rows.find((row) => row.companyId === endings[0]!.companyId) : connected;
  if (holder) return { kind: "store", holder };
  if (!connected && marks.some((mark) => mark.kind === "connecting" && now.getTime() - mark.at.getTime() < connectingMarkMs)) return { kind: "retry" };
  return { kind: "drop", reason: connected ? "held_by_another_business" : "no_holder" };
}
