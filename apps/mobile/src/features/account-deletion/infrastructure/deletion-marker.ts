import { z } from "zod";
import { err, ok } from "@shared/functional";
import { deletionScopeSchema } from "@shared/contracts/account-deletion";
import type { DeletionMarkerStore } from "@mobile/features/account-deletion/application/settle-deletion";

const key = "yoyos_account_deletion_v1";
const markerSchema = z.strictObject({
  userId: z.string().min(1), companyId: z.string().min(1).nullable(), scope: deletionScopeSchema,
  companyName: z.string().nullable(), state: z.enum(["sent", "deleted"]),
});

type Storage = Readonly<{
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
}>;

const failed = () => err({ code: "SECURE_STORAGE_ERROR" as const, message: "Cannot access the deletion marker" });

export function createDeletionMarkerStore(storage: Storage): DeletionMarkerStore {
  return {
    /** A value that cannot be read or is not valid fails: nobody knows whose it is, so it clears nothing. */
    read: async () => {
      try {
        const raw = await storage.getItemAsync(key);
        if (raw === null) return ok(null);
        const parsed = markerSchema.safeParse(JSON.parse(raw));
        return parsed.success ? ok(parsed.data) : failed();
      } catch { return failed(); }
    },
    write: async (marker) => {
      try { await storage.setItemAsync(key, JSON.stringify(marker)); return ok(undefined); }
      catch { return failed(); }
    },
    /** Reads nothing, so a damaged value can always be removed. */
    remove: async () => {
      try { await storage.deleteItemAsync(key); return ok(undefined); }
      catch { return failed(); }
    },
  };
}
