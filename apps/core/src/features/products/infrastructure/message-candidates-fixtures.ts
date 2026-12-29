import { randomUUID } from "node:crypto";
import { ok } from "@shared/functional";
import { prisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { combinationKey } from "@core/src/features/products/domain/product-structure";
import { adminSql } from "@core/tests/support/admin-sql";

/** Test and benchmark support. Realistic store names built from type, connector, feature, color and style. */
const types = ["Polera", "Polo", "Casaca", "Pantalón", "Short", "Falda", "Vestido", "Gorra", "Zapatilla", "Mochila", "Chompa", "Blusa"];
const connectors = ["con", "para", "de", "sin"];
const features = ["capucha", "bolsillos", "cierre", "botones", "cuello alto", "estampado", "rayas", "cinturón", "encaje", "mangas largas", "correa"];
const colors = ["negro", "blanco", "rojo", "azul", "verde", "gris", "beige", "rosado", "mostaza", "celeste"];
const styles = ["slim", "clásico", "deportivo", "casual", "elegante", "básico", "juvenil", "vintage", "premium", "ligero"];

/** Deterministic names, none of them containing «oversize» or «edición limitada», so benchmark targets stay unique. */
export function catalogNames(count: number, shape: "mixed" | "shared" = "mixed"): string[] {
  return Array.from({ length: count }, (_, index) => {
    const type = shape === "shared" ? "Polera" : types[index % types.length]!;
    const feature = features[Math.floor(index / types.length) % features.length]!;
    const color = colors[Math.floor(index / (types.length * features.length)) % colors.length]!;
    const style = styles[Math.floor(index / (types.length * features.length * colors.length)) % styles.length]!;
    const connector = connectors[(index * 7) % connectors.length]!;
    const serial = Math.floor(index / (types.length * features.length * colors.length * styles.length));
    return `${type} ${connector} ${feature} ${color} ${style}${serial ? ` ${serial}` : ""}`;
  });
}

/** Inserts active products with one active variant each, in chunks; `hidden` says which (by index in `names`) are hidden. Call inside withTenantIsolation. */
export async function insertProductNames(names: readonly string[], hidden: (index: number) => boolean = () => false): Promise<string[]> {
  const ids: string[] = [];
  const now = new Date();
  for (let from = 0; from < names.length; from += 2_000) {
    const chunk = names.slice(from, from + 2_000).map((name, offset) => ({ id: randomUUID(), name, hidden: hidden(from + offset) }));
    ids.push(...chunk.map(({ id }) => id));
    const result = await withinTransaction(async () => {
      await prisma.product.createMany({ data: chunk.map(({ id, name, hidden: isHidden }) => ({ id, name, hidden: isHidden, currency: "PEN", qrCode: id, status: "active", createdAt: now, updatedAt: now, structureVersion: 1 })) });
      await prisma.productVariant.createMany({ data: chunk.map(({ id }) => ({ id: randomUUID(), productId: id, combinationKey: combinationKey({}), salePrice: 10, qrCode: randomUUID(), status: "active" })) });
      return ok(null);
    });
    if (!result.success) throw new Error("Unable to insert products");
    // With statistics from a near-empty "Product", PostgreSQL checks each variant's foreign key by reading every product of the
    // company, so a large insert grows quadratically and outlives its transaction. Refresh them once the first chunk is committed.
    if (from === 0 && names.length > chunk.length) await adminSql('ANALYZE "Product"');
  }
  return ids;
}

/** Occupies every connection of the pool with an open transaction until `release` is called; resolves once all are held. */
export async function holdEveryConnection(company: string, connections = 10) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let acquired!: () => void;
  const allHeld = new Promise<void>((resolve) => { acquired = resolve; });
  let count = 0;
  const done = Promise.all(Array.from({ length: connections }, () => withTenantIsolation(company, () => withinTransaction(async () => {
    await prisma.$queryRaw`SELECT 1`;
    count += 1;
    if (count === connections) acquired();
    await gate;
    return { success: true as const, data: null };
  }, { timeout: 60_000, maxWait: 10_000 }))));
  await allHeld;
  return { release, done };
}
