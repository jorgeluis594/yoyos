import { randomUUID } from "node:crypto";
import { prisma } from "@core/src/shared/infrastructure/persistance";

const nameKey = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").replace(/\s/g, "").toLowerCase();
type Common = Readonly<{ id?: string; position: number; visibleToBuyers?: boolean; deletedAt?: Date | null }>;
const now = () => new Date();

/** A wallet method of the current tenant; the QR image row must exist (Image FK), as in production. */
export async function seedWalletMethod(name: string, input: Common & Readonly<{ imageId: string; provider?: string; holder?: string; walletProvider?: string | null }>) {
  const id = input.id ?? randomUUID();
  await prisma.companyPaymentMethod.create({ data: { id, kind: "digital_wallet", name, nameKey: nameKey(name), visibleToBuyers: input.visibleToBuyers ?? true, position: input.position,
    walletProvider: input.walletProvider ?? null, imageId: input.imageId, details: { provider: input.provider ?? name, holder: input.holder ?? "Ana" },
    deletedAt: input.deletedAt ?? null, createdAt: now(), updatedAt: now() } });
  return id;
}

/** A bank transfer method of the current tenant. */
export async function seedTransferMethod(name: string, input: Common & Readonly<{ bank?: string; holder?: string; accountNumber?: string; cci?: string | null; imageId?: string | null }>) {
  const id = input.id ?? randomUUID();
  await prisma.companyPaymentMethod.create({ data: { id, kind: "bank_transfer", name, nameKey: nameKey(name), visibleToBuyers: input.visibleToBuyers ?? true, position: input.position,
    imageId: input.imageId ?? null, details: { bank: input.bank ?? name, holder: input.holder ?? "Ana", accountNumber: input.accountNumber ?? "00123", cci: input.cci ?? null },
    deletedAt: input.deletedAt ?? null, createdAt: now(), updatedAt: now() } });
  return id;
}

/** A cash method of the current tenant: never visible to buyers. */
export async function seedCashMethod(name: string, input: Readonly<{ position: number }>) {
  const id = randomUUID();
  await prisma.companyPaymentMethod.create({ data: { id, kind: "cash", name, nameKey: nameKey(name), visibleToBuyers: false, position: input.position, details: {}, createdAt: now(), updatedAt: now() } });
  return id;
}
