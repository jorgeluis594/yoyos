import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { chatMessageOutcomesSchema } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ProductId } from "@core/src/features/products/domain/product";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

/** The newest outcome rows read per call: text outcomes far outnumber photo ones during a busy live, so the read is bounded. */
const maxOutcomeRows = 200;
/** The most products handed to the cascade: the newest distinct ones. */
const maxRecentProducts = 10;

/** The products other chats of the company added by photo, or found by photo but left without a variant, since `since`, newest first and without repeats. They only help a screenshot's candidate list, never choose by themselves. */
export async function findRecentPhotoProducts(chatId: ChatId, since: Date): Promise<Result<readonly ProductId[], PersistenceError>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<{ outcomes: unknown }[]>`
      SELECT o."outcomes"
      FROM "ChatMessageOutcome" o
      JOIN "ChatMessage" m ON m."companyId" = o."companyId" AND m."id" = o."messageId"
      WHERE o."companyId" = ${companyId}::uuid AND o."createdAt" >= ${since} AND m."chatId" <> ${chatId}::uuid AND m."imageId" IS NOT NULL
      ORDER BY o."createdAt" DESC
      LIMIT ${maxOutcomeRows}`;
    const ids = new Set<ProductId>();
    for (const row of rows) {
      const parsed = chatMessageOutcomesSchema.safeParse(row.outcomes);
      if (!parsed.success) continue;
      for (const outcome of parsed.data) {
        const identification = outcome.kind === "added" || outcome.kind === "variant_missing" ? outcome.identification : null;
        if (identification && identification.method !== "text") ids.add(identification.productId);
      }
      if (ids.size >= maxRecentProducts) break;
    }
    return ok([...ids].slice(0, maxRecentProducts));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_find_recent_photo_products", companyId, err: cause }, "unable_to_find_recent_photo_products");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the recent photo products" });
  }
}
