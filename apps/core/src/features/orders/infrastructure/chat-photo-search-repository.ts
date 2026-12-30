import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { PhotoSearch } from "@core/src/features/products/domain/photo-search";
import { photoSearchSchema } from "@core/src/features/products/photo-search-composition";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;

const invalid = () => err({ code: "INVALID_STORED_DATA" as const, message: "Invalid photo search" });

function unavailable(event: string, cause: unknown, message: string) {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event, err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message });
}

/** Stores what the search of a photo message answered. Once per message: the message's outcome, recorded first in the same transaction, stops a second run. */
export async function insertPhotoSearch(messageId: ChatMessageId, search: PhotoSearch): Promise<Result<null, PersistenceError | InvalidStoredData>> {
  const parsed = photoSearchSchema.safeParse(search);
  if (!parsed.success) return invalid();
  const { result, seen, askedValues, products, otherMatter } = parsed.data;
  try {
    await prisma.$executeRaw`INSERT INTO "ChatPhotoSearch" ("companyId", "messageId", "result", "seen", "askedValues", "products", "otherMatter")
      VALUES (${getCompanyId()}::uuid, ${messageId}::uuid, ${result}::"ChatPhotoSearchResult", ${seen}, ${JSON.stringify(askedValues)}::jsonb, ${JSON.stringify(products)}::jsonb, ${otherMatter})`;
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_save_photo_search", cause, "Unable to save the photo search");
  }
}

/** The stored searches of the given messages in one read. A message without one is absent from the map. */
export async function findPhotoSearches(messageIds: readonly ChatMessageId[]): Promise<Result<ReadonlyMap<ChatMessageId, PhotoSearch>, PersistenceError | InvalidStoredData>> {
  if (!messageIds.length) return ok(new Map());
  let rows: Array<Record<string, unknown> & { messageId: string }>;
  try {
    rows = await prisma.$queryRaw<typeof rows>`SELECT "messageId", "result", "seen", "askedValues", "products", "otherMatter" FROM "ChatPhotoSearch"
      WHERE "companyId" = ${getCompanyId()}::uuid AND "messageId" = ANY(${[...messageIds]}::uuid[])`;
  } catch (cause) {
    return unavailable("unable_to_find_photo_searches", cause, "Unable to read the photo searches");
  }
  const found = new Map<ChatMessageId, PhotoSearch>();
  for (const { messageId, ...row } of rows) {
    const parsed = photoSearchSchema.safeParse(row);
    if (!parsed.success) return invalid();
    found.set(messageId as ChatMessageId, parsed.data as unknown as PhotoSearch);
  }
  return ok(found);
}
