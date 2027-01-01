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
      return ok(await prisma.image.create({ data: { storageKey, contentHash: options.contentHash, ...(options.sourceUrl === undefined ? {} : { sourceUrl: options.sourceUrl }) }, select: { id: true } }));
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

/** Removes the record of an image nothing points to and answers where its file is; null when there was none. */
export async function deleteImageRecord(id: string) {
  try {
    const found = await prisma.image.findFirst({ where: { id }, select: { storageKey: true } });
    if (found) await prisma.image.deleteMany({ where: { id } });
    return ok(found?.storageKey ?? null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_delete_image_record", err: cause }, "unable_to_delete_image_record");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to delete image record" });
  }
}
