import { rememberedKinds, type VoucherKind } from "@shared/in-store-voucher";

type Storage = Readonly<{ getItemAsync: (key: string) => Promise<string | null>; setItemAsync: (key: string, value: string) => Promise<void> }>;
const key = "yoyos_store_voucher";

/** The last voucher used on this phone, which the next sale proposes. */
export function createVoucherPreference(storage: Storage) {
  return {
    read: async (): Promise<VoucherKind | null> => {
      try {
        const stored = await storage.getItemAsync(key);
        return rememberedKinds.find((kind) => kind === stored) ?? null;
      } catch { return null; }
    },
    save: async (kind: VoucherKind): Promise<void> => {
      if (rememberedKinds.includes(kind)) await storage.setItemAsync(key, kind).catch(() => undefined);
    },
  };
}
