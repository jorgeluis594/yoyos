import { z } from "zod";
import { walletProviderSchema } from "@shared/wallet-providers";
import { samePaymentMethods, type ChoosablePaymentMethod } from "@mobile/features/orders/domain/payment-method-choice";

type Storage = Readonly<{
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
}>;

const methodSchema = z.strictObject({ id: z.uuid(), name: z.string().min(1).max(200), kind: z.enum(["digital_wallet", "bank_transfer", "cash"]),
  visibleToBuyers: z.boolean(), walletProvider: walletProviderSchema.nullable() });
const indexSchema = z.array(z.uuid()).max(100);

/**
 * The last list of methods per company, kept on the phone. One key per method plus an index of the ordered ids
 * (one key would pass the 2048-byte value limit at about 12 methods). An unreadable value makes the whole copy absent.
 */
export function createPaymentMethodsCache(storage: Storage) {
  const indexKey = (companyId: string) => `yoyos_payment_methods_${companyId}`;
  const methodKey = (companyId: string, id: string) => `yoyos_payment_method_${companyId}_${id}`;

  async function readIndex(companyId: string): Promise<string[] | null> {
    try {
      const raw = await storage.getItemAsync(indexKey(companyId));
      if (raw === null) return null;
      const parsed = indexSchema.safeParse(JSON.parse(raw));
      return parsed.success && new Set(parsed.data).size === parsed.data.length ? parsed.data : null;
    } catch { return null; }
  }
  async function readMethod(companyId: string, id: string): Promise<ChoosablePaymentMethod | null> {
    try {
      const raw = await storage.getItemAsync(methodKey(companyId, id));
      if (raw === null) return null;
      const parsed = methodSchema.safeParse(JSON.parse(raw));
      return parsed.success && parsed.data.id === id ? parsed.data : null;
    } catch { return null; }
  }
  async function removeKeys(companyId: string, ids: readonly string[]): Promise<void> {
    await Promise.allSettled([...ids.map(id => storage.deleteItemAsync(methodKey(companyId, id))), storage.deleteItemAsync(indexKey(companyId))]);
  }
  /** The cached list, every method key read in parallel; null (and the copy deleted) when anything is unreadable. */
  async function read(companyId: string): Promise<readonly ChoosablePaymentMethod[] | null> {
    const index = await readIndex(companyId);
    if (index === null) { await storage.deleteItemAsync(indexKey(companyId)).catch(() => undefined); return null; }
    const methods = await Promise.all(index.map(id => readMethod(companyId, id)));
    if (methods.some(method => method === null)) { await removeKeys(companyId, index); return null; }
    return methods as ChoosablePaymentMethod[];
  }
  return {
    read,
    /** Writes only what changed: nothing when the list equals the cached one. */
    save: async (companyId: string, methods: readonly ChoosablePaymentMethod[]): Promise<void> => {
      const previous = await read(companyId);
      if (previous !== null && samePaymentMethods(previous, methods)) return;
      const before = new Map((previous ?? []).map(method => [method.id, method]));
      try {
        for (const method of methods) {
          const cached = before.get(method.id);
          if (cached && samePaymentMethods([cached], [method])) continue;
          await storage.setItemAsync(methodKey(companyId, method.id), JSON.stringify(method));
        }
        const ids = methods.map(method => method.id);
        if (previous === null || previous.map(method => method.id).join() !== ids.join()) await storage.setItemAsync(indexKey(companyId), JSON.stringify(ids));
        const kept = new Set(ids);
        await Promise.allSettled([...before.keys()].filter(id => !kept.has(id)).map(id => storage.deleteItemAsync(methodKey(companyId, id))));
      } catch {
        // A copy that could not be written whole is dropped: the next read finds none rather than a mixed list.
        await removeKeys(companyId, [...new Set([...before.keys(), ...methods.map(method => method.id)])]);
      }
    },
    /**
     * Deletes every method and then the index, only if all of them went: it is the one thing that names them. Fails when
     * something is left, an index that cannot be read included.
     */
    clear: async (companyId: string): Promise<void> => {
      const raw = await storage.getItemAsync(indexKey(companyId));
      if (raw === null) return;
      const ids = indexSchema.parse(JSON.parse(raw));
      const results = await Promise.allSettled(ids.map(id => storage.deleteItemAsync(methodKey(companyId, id))));
      if (results.some(result => result.status === "rejected")) throw new Error("Unable to delete the payment methods");
      await storage.deleteItemAsync(indexKey(companyId));
    },
  };
}
export type PaymentMethodsCache = ReturnType<typeof createPaymentMethodsCache>;
