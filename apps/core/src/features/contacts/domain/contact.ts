export type { CustomerId } from "@core/src/features/customers/domain/customer";

export type WhatsAppContact = Readonly<{ id: string; whatsappAccountId: string; whatsappLid: string; createdAt: Date; updatedAt: Date }>;

export function validWhatsAppLid(value: string): boolean {
  return value.length <= 128 && /^[0-9]+@lid$/.test(value);
}
