import { z } from "zod";

type Storage = Readonly<{
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
}>;

/** One key per account, so two people or two businesses that share a phone keep their own. SecureStore refuses `:` in a key. */
const keyOf = (account: string) => `yoyos_sale_branch_${account.replace(/[^A-Za-z0-9._-]/g, "_")}`;

/** The branch an account last chose. It only saves a tap: a phone that cannot read or write it asks again. */
export function createSelectedBranchStore(storage: Storage) {
  return {
    read: async (account: string): Promise<string | null> => {
      try {
        const parsed = z.uuid().safeParse(await storage.getItemAsync(keyOf(account)));
        return parsed.success ? parsed.data : null;
      } catch { return null; }
    },
    save: async (account: string, branchId: string): Promise<void> => {
      await storage.setItemAsync(keyOf(account), branchId).catch(() => undefined);
    },
    forget: async (account: string): Promise<void> => {
      await storage.deleteItemAsync(keyOf(account)).catch(() => undefined);
    },
    /** As `forget`, but a failure is not hidden. */
    erase: (account: string): Promise<void> => storage.deleteItemAsync(keyOf(account)),
  };
}
