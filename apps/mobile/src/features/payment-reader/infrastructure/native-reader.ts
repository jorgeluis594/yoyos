import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { notificationReader, type NotificationReaderError } from "@mobile/modules/notification-reader";
import type { NativeReader, ReaderError } from "../application/ports";

const toReaderError = (error: NotificationReaderError): ReaderError => ({ code: error.code, message: error.message });
const settled = <T>(result: Result<T, NotificationReaderError>): Result<T, ReaderError> => (result.success ? ok(result.data) : err(toReaderError(result.error)));

/** Adapter over the notification reader native module: the module validates what it receives, this only maps its errors. */
export const nativeReader: NativeReader = {
  configure: async (configuration) => settled(await notificationReader.configure({ ...configuration, packages: [...configuration.packages] })),
  readConfiguration: async () => {
    const result = settled(await notificationReader.readConfiguration());
    return result.success ? ok({ ...result.data }) : result;
  },
  listCaptured: async () => settled(await notificationReader.listCaptured()),
  remove: async (ids) => settled(await notificationReader.remove([...ids])),
  markFailed: async (ids, kind) => settled(await notificationReader.markFailed([...ids], kind)),
  resetFailed: async () => settled(await notificationReader.resetFailed()),
  clear: async () => settled(await notificationReader.clear()),
};
