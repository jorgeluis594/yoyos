import { log } from "@core/src/shared/infrastructure/logger";
import { inActiveTransaction, prisma } from "@core/src/shared/infrastructure/persistance";
import { transactionFailureStage } from "@core/src/shared/infrastructure/persistence-error";
import type { ImageRepository } from "@core/src/shared/images/application/images";
import { err, ok } from "@shared/functional";
import { Prisma } from "@prisma/client";

function isPersistenceFailure(cause: unknown) {
  return cause instanceof Prisma.PrismaClientKnownRequestError
    || cause instanceof Prisma.PrismaClientUnknownRequestError
    || cause instanceof Prisma.PrismaClientInitializationError;
}

export const imageRepository: ImageRepository = {
  async create(storageKey, options) {
    try {
      return ok(await prisma.image.create({ data: options ? { storageKey, sourceUrl: options.sourceUrl } : { storageKey }, select: { id: true } }));
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_create_image_record", err: cause }, "unable_to_create_image_record");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to create image record" });
    }
  },
  async find(id) {
    try {
      return ok(await prisma.image.findFirst({ where: { id }, select: { id: true, storageKey: true } }));
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      // Inside an editing transaction a timeout or lock conflict is the transaction boundary's to report.
      if (inActiveTransaction() && transactionFailureStage(cause)) throw cause;
      log.error({ event: "unable_to_find_image_record", err: cause }, "unable_to_find_image_record");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to find image record" });
    }
  },
  async findMany(ids) {
    if (!ids.length) return ok([]);
    try {
      return ok(await prisma.image.findMany({ where: { id: { in: [...ids] } }, select: { id: true, storageKey: true } }));
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      // Same rule as find: inside an editing transaction a timeout or lock conflict is the transaction boundary's to report.
      if (inActiveTransaction() && transactionFailureStage(cause)) throw cause;
      log.error({ event: "unable_to_find_image_records", count: ids.length, err: cause }, "unable_to_find_image_records");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to find image records" });
    }
  },
};

/** For the deletion of a whole business, in its tenant context: failures throw and the caller handles them. */
export const companyImages = {
  /** By id, so that a caller can go through every image without deleting any. */
  readAfter: (afterId: string | null, limit: number) => prisma.image.findMany({
    where: afterId === null ? {} : { id: { gt: afterId } }, orderBy: { id: "asc" }, take: limit, select: { id: true, storageKey: true },
  }),
  deleteRows: async (ids: readonly string[]) => (await prisma.image.deleteMany({ where: { id: { in: [...ids] } } })).count,
};
