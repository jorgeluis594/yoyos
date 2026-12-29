import { z } from "zod";
import type { NoticeStore, StoredRegistration } from "../application/ports";

export type SecureValueStorage = Readonly<{
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
}>;

const registrationKey = "yoyos_notice_registration";
const pendingKey = "yoyos_notice_pending_unregister";
const promptedKey = "yoyos_notice_prompted";
const handledKey = "yoyos_notice_handled";
const handledLimit = 50;
const handledSchema = z.array(z.string());

/** Secure storage of the last registration, the pending unregister token, the once-per-installation prompt flag and the latest opened taps. */
export function createNoticeStore(storage: SecureValueStorage): NoticeStore {
  const read = async (key: string) => { try { return await storage.getItemAsync(key); } catch { return null; } };
  const write = async (key: string, value: string) => { try { await storage.setItemAsync(key, value); } catch { /* the next check registers again */ } };
  const remove = async (key: string) => { try { await storage.deleteItemAsync(key); } catch { /* nothing to clear */ } };
  const readHandled = async (): Promise<readonly string[]> => {
    try {
      const parsed = handledSchema.safeParse(JSON.parse((await read(handledKey)) ?? "[]"));
      return parsed.success ? parsed.data : [];
    } catch { return []; }
  };
  // One after another, so two quick taps do not overwrite each other.
  let adding = Promise.resolve();
  return {
    readRegistration: async () => {
      const raw = await read(registrationKey);
      if (raw === null) return null;
      try {
        const value = JSON.parse(raw) as Partial<StoredRegistration>;
        return typeof value.fingerprint === "string" && typeof value.token === "string" ? { fingerprint: value.fingerprint, token: value.token } : null;
      } catch { return null; }
    },
    writeRegistration: (registration) => write(registrationKey, JSON.stringify(registration)),
    clearRegistration: () => remove(registrationKey),
    readPendingUnregister: () => read(pendingKey),
    writePendingUnregister: (token) => write(pendingKey, token),
    clearPendingUnregister: () => remove(pendingKey),
    wasPrompted: async () => (await read(promptedKey)) === "1",
    markPrompted: () => write(promptedKey, "1"),
    readHandledResponses: readHandled,
    addHandledResponse: (id) => {
      adding = adding.then(async () => write(handledKey, JSON.stringify([...(await readHandled()), id].slice(-handledLimit))));
      return adding;
    },
  };
}

/** Deletes the last registration. Unlike the store's `clearRegistration`, a failure is not hidden. */
export const eraseNoticeRegistration = (storage: Pick<SecureValueStorage, "deleteItemAsync">): Promise<void> => storage.deleteItemAsync(registrationKey);
