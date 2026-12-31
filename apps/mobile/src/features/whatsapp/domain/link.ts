import type { CompanyId, LinkId, UserId, WhatsAppAccountId } from "@mobile/features/whatsapp/domain/ids";

export type WhatsAppLink = Readonly<{
  id: LinkId;
  companyId: CompanyId;
  linkedByUserId: UserId;
  /** Fixed by the first message of the account, not by the connection. */
  accountId: WhatsAppAccountId | null;
  /** The linked device's own number, as `+` and digits; null until a connection gave it. */
  phoneNumber: string | null;
  /** null = its number was never checked against core: nothing is read from the inbox meanwhile. */
  numberCheckedAt: Date | null;
  startedAt: Date;
  /** null = active. At most one active link per installation. */
  endedAt: Date | null;
}>;

export type LinkAssignment =
  | Readonly<{ kind: "existing"; link: WhatsAppLink }>
  | Readonly<{ kind: "claim"; link: WhatsAppLink }>
  | Readonly<{ kind: "orphan" }>;

/** Prefers the link already assigned to the account (even an ended one), then claims the active link without account. */
export function assignLink(links: readonly WhatsAppLink[], accountId: WhatsAppAccountId): LinkAssignment {
  const existing = links.find((link) => link.accountId === accountId);
  if (existing) return { kind: "existing", link: existing };
  const claimable = links.find((link) => link.endedAt === null && link.accountId === null);
  return claimable ? { kind: "claim", link: claimable } : { kind: "orphan" };
}

/** Where a message is stored: under a link (claiming it for the account when it has none yet) or orphaned. */
export type Placement =
  | Readonly<{ kind: "linked"; link: WhatsAppLink; claim: boolean }>
  | Readonly<{ kind: "orphan" }>;

/**
 * One placement per account of a batch. Only the first account that would claim the active link gets `claim: true`;
 * any other account without a link of its own is an orphan, so the link is claimed once per batch.
 */
export function placementsByAccount(links: readonly WhatsAppLink[], accountIds: readonly WhatsAppAccountId[]): ReadonlyMap<WhatsAppAccountId, Placement> {
  const placements = new Map<WhatsAppAccountId, Placement>();
  let claimed = false;
  for (const accountId of accountIds) {
    if (placements.has(accountId)) continue;
    const assignment = assignLink(links, accountId);
    if (assignment.kind === "existing") placements.set(accountId, { kind: "linked", link: assignment.link, claim: false });
    else if (assignment.kind === "claim" && !claimed) {
      claimed = true;
      placements.set(accountId, { kind: "linked", link: assignment.link, claim: true });
    } else placements.set(accountId, { kind: "orphan" });
  }
  return placements;
}
