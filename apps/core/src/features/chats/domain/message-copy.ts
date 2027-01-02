import type { CopyPairing } from "@core/src/features/chats/domain/mobile-message";
import type { PhotoState } from "@core/src/features/chats/domain/provider-message";

/** Which way brought a message. A row without uploader was brought by the provider. */
export type MessageWay = "phone" | "provider";

export type CopyContent =
  /** `chosenOption`: the row of a list the buyer touched; only in an incoming text. */
  | Readonly<{ type: "text"; text: string; chosenOption?: string }>
  | Readonly<{ type: "image"; caption: string | null; imageId: string | null; photoState: PhotoState; contentHash: string | null }>
  /** Only the provider brings it. `key` is null until its file is stored. */
  | Readonly<{ type: "audio"; mediaId: string; key: string | null }>;

/** A message of a chat as the comparison between ways sees it. */
export type CopyRow = Readonly<{
  id: string; externalId: string; whatsappMessageId: string; pairedMessageId: string | null; direction: "incoming" | "outgoing";
  sentAt: Date | null; receivedAt: Date; fromHistory: boolean;
  uploadedByUserId: string | null; registeredBySessionId: string | null; sentFromAppByUserId: string | null;
  content: CopyContent;
}>;

/** What one way brings. `id` is the one the row takes when the message is new to the chat. */
export type IncomingCopy = Omit<CopyRow, "pairedMessageId" | "fromHistory"> & Readonly<{ history: boolean }>;

export type { CopyPairing };

export type CopyOutcome = Readonly<{
  row: CopyRow;
  created: boolean;
  /** A history row that this copy turned into a new message. */
  becameNew: boolean;
  /** The row had no image and took this copy's. */
  tookImage: boolean;
  /** Set when this call joined the two ways of one message. */
  paired: CopyPairing | null;
}>;

export type CopyPlan = Readonly<{ outcomes: readonly CopyOutcome[]; inserted: readonly CopyRow[]; changed: readonly CopyRow[] }>;

export const wayOf = (row: Readonly<{ uploadedByUserId: string | null }>): MessageWay => row.uploadedByUserId === null ? "provider" : "phone";

const gap = (a: Date | null, b: Date | null) => a === null || b === null ? null : Math.abs(a.getTime() - b.getTime());

function sameContent(a: CopyContent, b: CopyContent): boolean {
  if (a.type === "text") return b.type === "text" && a.text === b.text;
  return a.type === "image" && b.type === "image" && a.caption === b.caption && a.contentHash !== null && a.contentHash === b.contentHash;
}

/** Whether a stored row and a copy of the other way, with another identifier, are one message. */
export function isSameMessage(
  stored: Pick<CopyRow, "direction" | "sentAt" | "content" | "uploadedByUserId" | "pairedMessageId">,
  incoming: Pick<CopyRow, "direction" | "sentAt" | "content" | "uploadedByUserId">,
  windowMs: number,
): boolean {
  const apart = gap(stored.sentAt, incoming.sentAt);
  return stored.pairedMessageId === null && wayOf(stored) !== wayOf(incoming) && stored.direction === incoming.direction
    && apart !== null && apart <= windowMs && sameContent(stored.content, incoming.content);
}

/** The row after a copy of the same message met it. */
function met(row: CopyRow, copy: IncomingCopy, pairWith: string | null): Readonly<{ row: CopyRow; becameNew: boolean; tookImage: boolean }> {
  // A history row met by a new copy becomes new, with the reception, uploader and session of the new copy.
  const becameNew = row.fromHistory && !copy.history;
  // The phone's file is the one a provider photo still lacks.
  const tookImage = row.content.type === "image" && row.content.imageId === null && copy.content.type === "image" && copy.content.imageId !== null;
  // The row of a list comes only by the provider, which may arrive after the phone stored the same text.
  const tookOption = row.content.type === "text" && row.content.chosenOption === undefined && copy.content.type === "text" && copy.content.chosenOption !== undefined
    ? { ...row.content, chosenOption: copy.content.chosenOption } : row.content;
  return {
    row: {
      ...row,
      pairedMessageId: row.pairedMessageId ?? pairWith,
      ...(becameNew ? { fromHistory: false, receivedAt: copy.receivedAt, uploadedByUserId: copy.uploadedByUserId,
        registeredBySessionId: copy.registeredBySessionId, sentFromAppByUserId: copy.sentFromAppByUserId } : {}),
      content: tookImage && copy.content.type === "image" ? { ...copy.content, photoState: null, caption: row.content.type === "image" ? row.content.caption : null } : tookOption,
    },
    becameNew,
    tookImage,
  };
}

/**
 * Decides, for the copies of one chat in order, which are already stored and which are new. `stored` holds the rows that share an identifier with
 * any copy and the candidates of the other way around their send times. Pure: the caller holds the contact lock and writes the result.
 */
export function planMessageCopies(stored: readonly CopyRow[], copies: readonly IncomingCopy[], windowMs: number): CopyPlan {
  const rows = new Map(stored.map((row) => [row.id, row]));
  const inserted = new Set<string>();
  const changed = new Set<string>();
  // A row whose identifier comes in this batch belongs to that copy, so no other takes it by its content.
  const brought = new Set(copies.map((copy) => copy.whatsappMessageId));
  const outcomes = copies.map((copy): CopyOutcome => {
    const identifier = copy.whatsappMessageId;
    const byIdentifier = [...rows.values()].find((row) => row.whatsappMessageId === identifier || row.pairedMessageId === identifier);
    const match = byIdentifier ?? [...rows.values()]
      .filter((row) => !inserted.has(row.id) && !brought.has(row.whatsappMessageId) && isSameMessage(row, copy, windowMs))
      .sort((a, b) => gap(a.sentAt, copy.sentAt)! - gap(b.sentAt, copy.sentAt)!)[0];
    if (!match) {
      const { history, ...message } = copy;
      const row: CopyRow = { ...message, pairedMessageId: null, fromHistory: history };
      rows.set(row.id, row);
      inserted.add(row.id);
      return { row, created: true, becameNew: false, tookImage: false, paired: null };
    }
    const joins = match.pairedMessageId === null && wayOf(match) !== wayOf(copy);
    const result = met(match, copy, joins ? identifier : null);
    if (joins || result.becameNew || result.tookImage) {
      rows.set(match.id, result.row);
      changed.add(match.id);
    }
    return { row: result.row, created: false, becameNew: result.becameNew, tookImage: result.tookImage,
      paired: joins ? { by: byIdentifier ? "identifier" : copy.content.type === "text" ? "text" : "photo", deltaMs: gap(match.sentAt, copy.sentAt) } : null };
  });
  return {
    outcomes,
    inserted: [...inserted].map((id) => rows.get(id)!),
    changed: [...changed].filter((id) => !inserted.has(id)).map((id) => rows.get(id)!),
  };
}
