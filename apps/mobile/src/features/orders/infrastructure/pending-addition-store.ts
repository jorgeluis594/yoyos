import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { maxOrderLineQuantity } from "@shared/orders-edit";
import type { Addition } from "@mobile/features/orders/domain/addition-attempt";

const storedSchema = z.strictObject({ version: z.literal(1), additionId: z.uuid(), variantId: z.uuid(), quantity: z.number().int().min(1).max(maxOrderLineQuantity), label: z.string() });
const indexSchema = z.array(z.string().min(1));

type Storage = Readonly<{
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
}>;
export type PendingAdditionStoreError = Readonly<{ code: "PENDING_STORAGE_UNAVAILABLE" | "PENDING_ADDITION"; message: string }>;
type StoreResult<T> = Promise<Result<T, PendingAdditionStoreError>>;

const unavailable = (message: string) => err({ code: "PENDING_STORAGE_UNAVAILABLE" as const, message });

/** The unconfirmed addition of each order, one per company and order, written before it is sent and deleted on a definite answer. */
export function createPendingAdditionStore(storage: Storage) {
  const key = (companyId: string, orderId: string) => `yoyos_pending_addition_${companyId}_${orderId}`;
  // Secure storage cannot list its keys: the orders with an addition, per company, so all of them can be deleted.
  const indexKey = (companyId: string) => `yoyos_pending_additions_${companyId}`;
  let tail: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const next = tail.then(work);
    tail = next.catch(() => undefined);
    return next;
  };
  const readIndex = async (companyId: string): Promise<string[]> => {
    const raw = await storage.getItemAsync(indexKey(companyId));
    if (raw === null) return [];
    try { return indexSchema.safeParse(JSON.parse(raw)).data ?? []; } catch { return []; }
  };
  const writeIndex = (companyId: string, ids: readonly string[]) => ids.length === 0
    ? storage.deleteItemAsync(indexKey(companyId))
    : storage.setItemAsync(indexKey(companyId), JSON.stringify(ids));
  const read = async (companyId: string, orderId: string): StoreResult<Addition | null> => {
    try {
      const raw = await storage.getItemAsync(key(companyId, orderId));
      if (raw === null) return ok(null);
      let value: unknown;
      try { value = JSON.parse(raw); } catch { value = null; }
      const parsed = storedSchema.safeParse(value);
      if (!parsed.success) { await storage.deleteItemAsync(key(companyId, orderId)); return ok(null); }
      const { additionId, variantId, quantity, label } = parsed.data;
      return ok({ additionId, variantId, quantity, label });
    } catch { return unavailable("Cannot read the pending addition"); }
  };
  return {
    read,
    /** Refuses to write over another addition of the order: its doubt ends first. */
    save: async (companyId: string, orderId: string, addition: Addition): StoreResult<null> => {
      const stored = await read(companyId, orderId);
      if (!stored.success) return stored;
      if (stored.data && stored.data.additionId !== addition.additionId) return err({ code: "PENDING_ADDITION", message: "Another addition is unconfirmed" });
      try {
        // Indexed before it is written, so no addition is ever outside the index.
        await exclusive(async () => {
          const ids = await readIndex(companyId);
          if (!ids.includes(orderId)) await writeIndex(companyId, [...ids, orderId]);
          await storage.setItemAsync(key(companyId, orderId), JSON.stringify({ version: 1, ...addition }));
        });
        return ok(null);
      } catch { return unavailable("Cannot save the pending addition"); }
    },
    clear: async (companyId: string, orderId: string): StoreResult<null> => {
      try {
        await exclusive(async () => {
          await storage.deleteItemAsync(key(companyId, orderId));
          const ids = await readIndex(companyId);
          if (ids.includes(orderId)) await writeIndex(companyId, ids.filter(id => id !== orderId));
        });
        return ok(null);
      } catch { return unavailable("Cannot clear the pending addition"); }
    },
    /** Deletes every addition of the company. */
    removeAll: async (companyId: string): StoreResult<null> => {
      try {
        await exclusive(async () => {
          for (const orderId of await readIndex(companyId)) await storage.deleteItemAsync(key(companyId, orderId));
          await storage.deleteItemAsync(indexKey(companyId));
        });
        return ok(null);
      } catch { return unavailable("Cannot clear the pending additions"); }
    },
  };
}
export type PendingAdditionStore = ReturnType<typeof createPendingAdditionStore>;
