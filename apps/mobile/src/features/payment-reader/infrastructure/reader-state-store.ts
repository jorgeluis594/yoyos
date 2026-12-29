import { z } from "zod";
import { isCountry } from "@shared/country";
import { walletProviderSchema } from "@shared/wallet-providers";
import type { ReaderStateStore } from "../application/ports";

export type SecureValueStorage = Readonly<{
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
}>;

const lastReceivedSchema = z.object({ at: z.iso.datetime(), provider: walletProviderSchema });

// SecureStore keys accept only letters, digits, ".", "-" and "_".
const keyFor = (name: string, ownerKey: string) => `yoyos_payment_reader_${name}_${ownerKey.replace(/[^A-Za-z0-9._-]/g, "_")}`;

/** Secure storage of the account's reader state: the time core last acknowledged a payment and the country that reads its queue. */
export function createReaderStateStore(storage: SecureValueStorage): ReaderStateStore {
  const read = async (key: string) => { try { return await storage.getItemAsync(key); } catch { return null; } };
  const write = async (key: string, value: string) => { try { await storage.setItemAsync(key, value); } catch { /* the next acknowledgement writes again */ } };
  const writeChecked = async (key: string, value: string) => { try { await storage.setItemAsync(key, value); return true; } catch { return false; } };
  const remove = async (key: string) => { try { await storage.deleteItemAsync(key); } catch { /* nothing to clear */ } };
  return {
    readLastReceived: async (ownerKey) => {
      const raw = await read(keyFor("last_received", ownerKey));
      if (raw === null) return null;
      try {
        const parsed = lastReceivedSchema.safeParse(JSON.parse(raw));
        return parsed.success ? { at: new Date(parsed.data.at), provider: parsed.data.provider } : null;
      } catch { return null; }
    },
    writeLastReceived: (ownerKey, value) => write(keyFor("last_received", ownerKey), JSON.stringify({ at: value.at.toISOString(), provider: value.provider })),
    readCountry: async (ownerKey) => {
      const raw = await read(keyFor("country", ownerKey));
      return isCountry(raw) ? raw : null;
    },
    writeCountry: (ownerKey, country) => writeChecked(keyFor("country", ownerKey), country),
    clear: async (ownerKey) => {
      await remove(keyFor("last_received", ownerKey));
      await remove(keyFor("country", ownerKey));
    },
  };
}

/** Deletes what is kept of an account. Unlike the store's `clear`, a failure is not hidden; both keys are tried. */
export async function eraseReaderState(storage: Pick<SecureValueStorage, "deleteItemAsync">, ownerKey: string): Promise<void> {
  const results = await Promise.allSettled([storage.deleteItemAsync(keyFor("last_received", ownerKey)), storage.deleteItemAsync(keyFor("country", ownerKey))]);
  if (results.some((result) => result.status === "rejected")) throw new Error("Unable to delete the reader state");
}
