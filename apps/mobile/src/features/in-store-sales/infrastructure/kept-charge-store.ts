import { z } from "zod";
import { err, ok } from "@shared/functional";
import { customerDocumentTypes } from "@shared/customer-identity";
import { maxInStorePayments } from "@shared/in-store-charge";
import { currencies } from "@shared/money";
import { orderBillingSchema } from "@shared/orders-billing";
import type { Result } from "@shared/result";
import type { ChargeAccess, KeptCharge, KeptRead } from "@mobile/features/in-store-sales/domain/kept-charge";

/** SecureStore takes values of up to 2,048 bytes and a sale of 100 lines passes it, so the charge is kept in parts. */
export const partBytes = 1_900;

type Storage = Readonly<{
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
}>;

const money = z.object({ amount: z.number(), currency: z.enum(currencies) });
const named = z.object({ id: z.string(), name: z.string() });
const document = z.object({ type: z.enum(customerDocumentTypes), number: z.string() });
const consumer = z.object({ documentType: z.string(), documentNumber: z.string(), name: z.string() });
const business = z.object({ taxId: z.string(), legalName: z.string(), address: z.string() });
const variant = z.object({
  variantId: z.string(), productId: z.string(), productName: z.string(), variantAttributes: z.record(z.string(), z.string()), sku: z.string().nullable(),
  unitPrice: money, available: z.number(), volumePrices: z.array(z.object({ minQuantity: z.number(), unitPrice: money })), imageUrl: z.string().nullable(),
});

/** What is stored has its own schema: a change of a contract does not touch what phones have kept. */
const chargeSchema = z.object({
  attempt: z.object({ orderId: z.string(), paymentIds: z.array(z.string()).length(maxInStorePayments), documentId: z.string() }),
  shiftId: z.string(),
  sent: z.object({
    total: money, change: money.nullable(), customerName: z.string(), voucherOffered: z.boolean(),
    voucher: z.discriminatedUnion("kind", [z.object({ kind: z.literal("none") }), z.object({ kind: z.literal("sales_note") }),
      z.object({ kind: z.literal("consumer"), buyer: consumer }), z.object({ kind: z.literal("business"), buyer: business })]),
  }),
  lines: z.array(z.object({ variant, quantity: z.number(), short: z.number().nullable(), unavailable: z.boolean() })),
  rows: z.array(z.object({ paymentMethodId: z.string().nullable(), amount: z.string(), received: z.string(), typed: z.boolean() })),
  voucher: z.object({ kind: z.enum(["sales_note", "consumer", "business", "none"]).nullable(), consumer: consumer.nullable(), business: business.nullable() }),
  customer: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("picked"), customerId: z.string(), name: z.string(), phone: z.string(), document: document.nullable(), lastBilling: orderBillingSchema.nullable() }),
    z.object({ kind: z.literal("new"), name: z.string(), phone: z.string(), document: document.nullable() }),
  ]).nullable(),
  seller: named,
  branch: named.nullable(),
}) satisfies z.ZodType<KeptCharge>;

const slots = ["a", "b"] as const;
type Slot = (typeof slots)[number];
const headSchema = z.strictObject({ version: z.literal(1), orderId: z.string().min(1), slot: z.enum(slots), parts: z.number().int().positive(),
  voucher: z.enum(["sales_note", "consumer", "business", "none"]) });

const bytesOf = (char: string) => {
  const code = char.codePointAt(0)!;
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
};

/** Parts of at most `partBytes` UTF-8 bytes that never cut a character. */
export function partsOf(text: string): readonly string[] {
  const parts: string[] = [];
  let part = "";
  let size = 0;
  for (const char of text) {
    const bytes = bytesOf(char);
    if (size + bytes > partBytes) {
      parts.push(part);
      part = "";
      size = 0;
    }
    part += char;
    size += bytes;
  }
  return part ? [...parts, part] : parts;
}

/** The charge kept on this phone, one per company and person, from before it is sent until it ends. */
export function createKeptChargeStore(storage: Storage) {
  const headKey = ({ companyId, personId }: ChargeAccess) => `yoyos_store_charge_${companyId}_${personId}`;
  const partKey = (access: ChargeAccess, slot: Slot, index: number) => `${headKey(access)}_${slot}_${index}`;
  /** What Inicio says: whether each account that was asked about has a charge kept. */
  const held = new Map<string, boolean>();
  const listeners = new Set<() => void>();
  const note = (access: ChargeAccess, has: boolean) => {
    held.set(headKey(access), has);
    listeners.forEach((listener) => listener());
  };

  /** Reads and writes run one at a time: none of them sees another one half done. */
  let busy: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const mine = busy.then(run);
    busy = mine.catch(() => undefined);
    return mine;
  };

  const readHead = async (access: ChargeAccess) => {
    const raw = await storage.getItemAsync(headKey(access));
    if (raw === null) return null;
    try {
      const parsed = headSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch { return null; }
  };

  /** Empties a slot from its last part to the first, so a cut deletion still leaves a run that can be found. */
  async function empty(access: ChargeAccess, slot: Slot) {
    let count = 0;
    while (await storage.getItemAsync(partKey(access, slot, count)) !== null) count += 1;
    for (let index = count - 1; index >= 0; index -= 1) await storage.deleteItemAsync(partKey(access, slot, index));
  }

  /** A phone that cannot be read is a failure, which is not the same as nothing being kept. */
  async function read(access: ChargeAccess): Promise<Result<KeptRead | null>> {
    let head: Awaited<ReturnType<typeof readHead>>;
    try { head = await readHead(access); } catch {
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "The kept charge could not be read" });
    }
    note(access, head !== null);
    if (!head) {
      // SecureStore cannot list its keys: what a cut deletion left is emptied here.
      try { for (const slot of slots) await empty(access, slot); } catch { /* The next read empties it. */ }
      return ok(null);
    }
    let charge: KeptCharge | null = null;
    try {
      const parts = await Promise.all(Array.from({ length: head.parts }, (_, index) => storage.getItemAsync(partKey(access, head.slot, index))));
      if (parts.every((part) => part !== null)) {
        const parsed = chargeSchema.safeParse(JSON.parse(parts.join("")));
        if (parsed.success && parsed.data.attempt.orderId === head.orderId) charge = parsed.data;
      }
    } catch { /* The head alone still says which sale to verify. */ }
    return ok({ orderId: head.orderId, voucher: head.voucher, charge });
  }

  return {
    read: (access: ChargeAccess) => inTurn(() => read(access)),
    /** The parts go to the slot the head does not name, then the head: a write cut in the middle keeps the previous charge. */
    keep: (access: ChargeAccess, charge: KeptCharge): Promise<boolean> => inTurn(async () => {
      try {
        const previous = await readHead(access);
        const slot: Slot = previous?.slot === "a" ? "b" : "a";
        const parts = partsOf(JSON.stringify(charge));
        await empty(access, slot);
        await Promise.all(parts.map((part, index) => storage.setItemAsync(partKey(access, slot, index), part)));
        await storage.setItemAsync(headKey(access), JSON.stringify({ version: 1, orderId: charge.attempt.orderId, slot, parts: parts.length, voucher: charge.sent.voucher.kind }));
        note(access, true);
        if (previous) await empty(access, previous.slot).catch(() => undefined);
        return true;
      } catch { return false; }
    }),
    /**
     * Only the charge of `orderId`: an older one that ends late does not take the next one along. The head first: without it
     * nothing is kept, whatever else a cut leaves. A failure leaves it to be verified again.
     */
    forget: (access: ChargeAccess, orderId: string): Promise<void> => inTurn(async () => {
      try {
        if ((await readHead(access))?.orderId !== orderId) return;
        await storage.deleteItemAsync(headKey(access));
        note(access, false);
        for (const slot of slots) await empty(access, slot);
      } catch { /* The next opening verifies it again: same sale, same document. */ }
    }),
    /** Whether this account has a charge to review; `false` until it was looked for. */
    has: (access: ChargeAccess): boolean => held.get(headKey(access)) ?? false,
    refresh: async (access: ChargeAccess): Promise<void> => {
      try { note(access, await readHead(access) !== null); } catch { /* Nothing is said. */ }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
export type KeptChargeStore = ReturnType<typeof createKeptChargeStore>;
