import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { ok } from "@shared/functional";
import { getCompanyId, prisma, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { combinationKey } from "@core/src/features/products/domain/product-structure";
import type { OptionId, OptionValueId } from "@core/src/features/products/domain/product";
import { mainWarehouseName } from "@core/src/features/products/domain/warehouse";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { NonZeroInteger } from "@core/src/features/products/domain/stock-movement";
import { insertStockRows } from "@core/src/features/products/infrastructure/stock-movements";
import { applyStockMovements } from "@core/src/features/products/stock-writer";
import { resetCompanyStock } from "@core/tests/support/admin-sql";
import { findMainWarehouseId, insertMainWarehouse, newWarehouseId } from "@core/src/features/products/infrastructure/warehouse-repository";

/** Test and seed helper. Writes directly through Prisma, so call it inside withTenantIsolation. */
export type SeedOption = Readonly<{ name: string; values: readonly string[] }>;
export type SeedVariant = Readonly<{
  id?: string;
  /** Option name to value name. Needs one entry per option of the product. */
  attributes?: Readonly<Record<string, string>>;
  sku?: string | null;
  salePrice?: number;
  purchasePrice?: number | null;
  stock?: number | bigint;
  status?: "active" | "inactive";
  qrCode?: string;
  /** One of the product's `photoIds`: the variant's chosen photo. */
  photoId?: string | null;
  /** Tiers of the variant (minimum quantity and unit price), in any order. */
  volumePrices?: readonly Readonly<{ minQuantity: number; unitPrice: number }>[];
}>;
export type SeedProduct = Readonly<{
  id?: string;
  name?: string;
  description?: string | null;
  /** Image ids in position order; the first is the primary. */
  photoIds?: readonly string[];
  currency?: string;
  qrCode?: string;
  status?: string;
  /** Hidden from buyers; default false. */
  hidden?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
  structureVersion?: number;
  /** Ordered options. Without it, they come from the keys of the variants' attributes, values in order of first appearance. */
  options?: readonly SeedOption[];
  /** Without variants the product gets one active variant without options. */
  variants?: readonly SeedVariant[];
}>;
export type SeededProduct = Readonly<{
  productId: string;
  variantIds: readonly string[];
  optionIds: Readonly<Record<string, string>>;
  valueIds: Readonly<Record<string, Readonly<Record<string, string>>>>;
}>;

/** Test helper: gives the current company its main warehouse, as the `create-main-warehouse` job does; running it twice changes nothing. Call it inside withTenantIsolation. */
export async function seedMainWarehouse(): Promise<void> {
  const inserted = await insertMainWarehouse({ id: newWarehouseId(), name: mainWarehouseName });
  if (!inserted.success) throw new Error("Unable to seed the main warehouse");
}

function orFail(result: { success: boolean }): void {
  if (!result.success) throw new Error("Unable to seed stock");
}

/** Test helper: sets a variant's quantity in the current company's main warehouse (creating the warehouse and the row when missing). Call it inside withTenantIsolation. */
export async function setTestStock(variantId: string, quantity: number): Promise<void> {
  await seedMainWarehouse();
  const warehouseId = await findMainWarehouseId("write_stock");
  if (!warehouseId) throw new Error("The main warehouse is missing");
  const current = await prisma.warehouseStock.findUnique({ where: { warehouseId_variantId: { warehouseId, variantId } } });
  if (!current) { orFail(await insertStockRows([{ variantId: variantId as VariantId, quantity }], null)); return; }
  const difference = quantity - Number(current.quantity);
  // A seed has no acting seller: the difference is recorded as initial stock, the one cause that needs no user.
  if (difference !== 0) orFail(await withinTransaction(async () => applyStockMovements([{ variantId: variantId as VariantId, quantity: difference as NonZeroInteger, cause: { kind: "initial_stock", userId: null } }])));
}

/** Test helper: creates the company and its main warehouse, as registration and the `create-main-warehouse` job do. Call it inside withTenantIsolation of that company. */
export async function createTestCompany(args: Parameters<typeof prisma.company.create>[0]) {
  const company = await prisma.company.create(args);
  await seedMainWarehouse();
  return company;
}

function inferOptions(variants: readonly SeedVariant[]): SeedOption[] {
  const options = new Map<string, string[]>();
  for (const variant of variants) {
    for (const [name, value] of Object.entries(variant.attributes ?? {})) {
      const values = options.get(name) ?? [];
      if (!values.includes(value)) values.push(value);
      options.set(name, values);
    }
  }
  return [...options].map(([name, values]) => ({ name, values }));
}

const decimal = (amount: number) => new Prisma.Decimal(amount.toString());

export async function seedProduct(input: SeedProduct = {}): Promise<SeededProduct> {
  const variants = input.variants?.length ? input.variants : [{}];
  const options = input.options ?? inferOptions(variants);
  const productId = input.id ?? randomUUID();
  const now = new Date();
  const optionIds: Record<string, string> = {};
  const valueIds: Record<string, Record<string, string>> = {};
  for (const option of options) {
    optionIds[option.name] = randomUUID();
    valueIds[option.name] = Object.fromEntries(option.values.map((value) => [value, randomUUID()]));
  }
  const variantIds = variants.map((variant) => variant.id ?? randomUUID());

  const result = await withinTransaction(async () => {
    await prisma.product.create({ data: {
      id: productId, name: input.name ?? "Sample product", description: input.description ?? null,
      currency: input.currency ?? "PEN", qrCode: input.qrCode ?? randomUUID(), status: input.status ?? "active", hidden: input.hidden ?? false,
      createdAt: input.createdAt ?? now, updatedAt: input.updatedAt ?? now, structureVersion: input.structureVersion ?? 1,
    } });
    if (input.photoIds?.length) await prisma.productPhoto.createMany({ data: input.photoIds.map((imageId, position) => ({ productId, imageId, position })) });
    if (options.length) {
      await prisma.productOption.createMany({ data: options.map((option, position) => ({ id: optionIds[option.name], productId, name: option.name, position })) });
      await prisma.productOptionValue.createMany({ data: options.flatMap((option) => option.values.map((value, position) => ({
        id: valueIds[option.name][value], optionId: optionIds[option.name], productId, name: value, position }))) });
    }
    const links: { productId: string; variantId: string; optionId: string; valueId: string }[] = [];
    const rows = variants.map((variant, index) => {
      const combination: Record<OptionId, OptionValueId> = {};
      for (const option of options) {
        const value = variant.attributes?.[option.name];
        const valueId = value === undefined ? undefined : valueIds[option.name][value];
        if (valueId === undefined) throw new Error(`Seeded variant ${index} has no value of option ${option.name}`);
        combination[optionIds[option.name] as OptionId] = valueId as OptionValueId;
        links.push({ productId, variantId: variantIds[index], optionId: optionIds[option.name], valueId });
      }
      return { id: variantIds[index], productId, combinationKey: combinationKey(combination), sku: variant.sku ?? null,
        salePrice: decimal(variant.salePrice ?? 10), purchasePrice: variant.purchasePrice == null ? null : decimal(variant.purchasePrice),
        photoId: variant.photoId ?? null, qrCode: variant.qrCode ?? randomUUID(), status: variant.status ?? "active" };
    });
    await prisma.productVariant.createMany({ data: rows });
    await seedMainWarehouse();
    orFail(await insertStockRows(variants.map((variant, index) => ({ variantId: variantIds[index] as VariantId, quantity: Number(variant.stock ?? 0) })), null));
    if (links.length) await prisma.productVariantOptionValue.createMany({ data: links });
    const tiers = variants.flatMap((variant, index) => (variant.volumePrices ?? []).map((tier) => ({
      productId, variantId: variantIds[index], minQuantity: tier.minQuantity, unitPrice: decimal(tier.unitPrice) })));
    if (tiers.length) await prisma.productVariantVolumePrice.createMany({ data: tiers });
    return ok(null);
  });
  if (!result.success) throw new Error("Unable to seed product");
  return { productId, variantIds, optionIds, valueIds };
}

/** Removes every product of the current tenant with its stock, options and values. Orders that reference variants must be removed first. */
export async function deleteSeededProducts(): Promise<void> {
  await resetCompanyStock(getCompanyId());
  await prisma.productVariantVolumePrice.deleteMany({});
  await prisma.productVariant.deleteMany({});
  await prisma.productOption.deleteMany({});
  await prisma.productPhoto.deleteMany({});
  await prisma.product.deleteMany({});
}
