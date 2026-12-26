import type { PickerProduct } from "@mobile/features/orders/domain/variant-choice";
import type { CurrentPending } from "@mobile/features/whatsapp/domain/chat-pendings";
import type { CoreMessageId } from "@mobile/features/whatsapp/domain/ids";

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const messageId = uuid(1) as CoreMessageId;

const variant = (n: number, color: string, size: string, stock: number) =>
  ({ id: uuid(100 + n), attributes: { Color: color, Talla: size, Material: "Algodón" }, sku: null, price: 49, stock, volumePrices: [] });

export const polo: PickerProduct = { id: uuid(10), name: "Polo premium", currency: "PEN", photoUrl: null,
  variants: [variant(1, "Negro", "M", 6), variant(2, "Negro", "L", 2), variant(3, "Blanco", "M", 0)] };
export const basic: PickerProduct = { ...polo, id: uuid(11), name: "Polo básico", variants: [{ ...variant(4, "Negro", "M", 3), price: 35 }] };
export const polos = [basic, polo];

export const currentPending = (overrides: Partial<CurrentPending> = {}): CurrentPending => ({
  id: uuid(2), messageId, revision: "2026-12-26T10:00:00.000Z", kind: "product", name: null, options: [], known: {}, quantity: 1,
  question: "¿Cuál de estos quieres?", seen: null, ...overrides,
});
