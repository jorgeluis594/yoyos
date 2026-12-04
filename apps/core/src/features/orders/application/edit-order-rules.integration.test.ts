import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { orders } from "@core/src/features/orders/composition";
import type { EditOrderInput } from "@core/src/features/orders/application/edit-order";
import { parseRatedDeliverySelection } from "@core/src/features/orders/domain/order-state-machine";
import type { DeliveryEdit, OrderLineQuantity, OrderLineRequest, OrderPart } from "@core/src/features/orders/domain/order-edit";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct, deleteSeededProducts } from "@core/src/features/products/infrastructure/product-seed";
import type { CompanyId, OrderId, PaymentId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const ana = { name: "Ana", phone: "999", identity: { kind: "absent" as const } };
const district = { country: "PE", districtCode: "150101", district: "Lima", province: "Lima", department: "Lima" };
const pricing = { quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1 };
const homeOf = (author: object) => ({ method: "home", recipient: ana, destination: { address: "Av. Lima 123", ...district, instructions: "Timbre roto" }, pricing, recordedBy: author });
const documented = (document: string, documentType = "national_id") => ({ name: "Ana", phone: "999", identity: { kind: "document" as const, documentType: documentType as "national_id", document } });
const agencyId = randomUUID();
const agencyOf = (author: object) => ({ method: "agency", recipient: documented("12345678"), destination: district, pricing, recordedBy: author,
  courier: { id: randomUUID(), name: "Shalom" }, agency: { id: agencyId, name: "Agencia Centro", address: "Jr. Union 1", location: district } });
const storeOf = (author: object) => ({ method: "store", recipient: ana, pickupPoint: { name: "Tienda", address: "Av. Arequipa 1", instructions: null }, settingsVersion: 1, recordedBy: author });

/** Order of «Traje» S (89.00), «Traje» M (89.00) and «Deadpool» M (120.00): 298.00. */
async function shop() {
  const companyId = randomUUID() as CompanyId;
  const sellerId = randomUUID() as UserId;
  const seeded = await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Edit rules", country: "PE" } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId } });
    const traje = await seedProduct({ name: "Traje", variants: [{ attributes: { Talla: "S" }, salePrice: 89, stock: 50 }, { attributes: { Talla: "M" }, salePrice: 89, stock: 50 }] });
    const deadpool = await seedProduct({ name: "Deadpool", variants: [{ attributes: { Talla: "M" }, salePrice: 120, stock: 50 }] });
    const polo = await seedProduct({ name: "Polo volumen", variants: [{ attributes: { Talla: "M" }, salePrice: 10, stock: 500, volumePrices: [{ minQuantity: 10, unitPrice: 8 }] }] });
    return { traje: traje.variantIds as VariantId[], deadpool: deadpool.variantIds as VariantId[], polo: polo.variantIds as VariantId[] };
  });
  const [trajeS, trajeM] = seeded.traje as [VariantId, VariantId];
  const [deadpool] = seeded.deadpool as [VariantId];
  const [polo] = seeded.polo as [VariantId];
  const context = { companyId, userId: sellerId };
  const run = <T>(work: () => Promise<T>) => withTenantIsolation(companyId, async () => work());
  const create = (items: [VariantId, number][] = [[trajeS, 1], [trajeM, 1], [deadpool, 1]]) => run(async () => {
    const id = randomUUID() as OrderId;
    const [first, ...rest] = items.map(([variantId, quantity]) => ({ variantId, quantity: quantity as PositiveInteger }));
    const created = await orders.create({ id, items: [first!, ...rest] }, context);
    if (!created.success) throw new Error(created.error.message);
    return id;
  });
  const pay = (orderId: OrderId, amount: number) => run(() => orders.registerPayment({ orderId, paymentId: randomUUID() as PaymentId, amount: pen(amount), method: "digital_wallet", deductStockIfPartial: false }, context));
  const load = (orderId: OrderId) => run(async () => {
    const found = await orders.getAggregate(orderId, context);
    if (!found.success) throw new Error(found.error.message);
    return { order: found.data, revisions: orders.revisions(found.data) };
  });
  const edit = async (orderId: OrderId, parts: Partial<Record<OrderPart, object>>) => {
    const { revisions } = await load(orderId);
    const input: Record<string, unknown> = { orderId };
    for (const [part, value] of Object.entries(parts)) input[part] = { base: revisions[part as OrderPart], ...value };
    return run(() => orders.edit(input as EditOrderInput, context));
  };
  const lines = (...entries: [VariantId, number][]) => ({ lines: entries.map(([variantId, quantity]): OrderLineRequest => ({ variantId, quantity: quantity as OrderLineQuantity })) });
  const setDelivery = (id: OrderId, delivery: object, charge = 10) => run(() => prisma.order.update({ where: { id }, data: { delivery, deliveryCost: charge, deliveryCharge: charge, total: 298 + charge } }));
  const setBuyer = (id: OrderId, name: string, phone: string) => run(() => prisma.orderBuyer.create({ data: { orderId: id, name, phone } }));
  const cleanup = () => run(async () => {
    await prisma.payment.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.orderBuyer.deleteMany();
    await prisma.order.deleteMany();
    await deleteSeededProducts();
    await systemPrisma.user.delete({ where: { id: sellerId } });
    await prisma.company.delete({ where: { id: companyId } });
  });
  return { companyId, sellerId, context, trajeS, trajeM, deadpool, polo, run, create, pay, load, edit, lines, setDelivery, setBuyer, cleanup };
}
type Shop = Awaited<ReturnType<typeof shop>>;
async function inShop(work: (s: Shop) => Promise<void>) {
  const s = await shop();
  try { await work(s); } finally { await s.cleanup(); }
}
const unwrap = <T>(result: { success: true; data: T } | { success: false; error: unknown }) => { if (!result.success) throw new Error(JSON.stringify(result.error)); return result.data; };
const code = (result: { success: boolean }) => (result as { error?: { code?: string } }).error?.code;
const itemRows = (s: Shop, id: OrderId) => s.run(() => prisma.orderItem.findMany({ where: { orderId: id }, orderBy: { variantId: "asc" } }));

// ---- Items: validation of the requested lines ----

test("an items edit with no lines, a quantity outside 1 to 9999, a fractional quantity or a repeated variant is refused and writes nothing", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const before = await itemRows(s, id);
    const empty = await s.edit(id, { items: { lines: [] } });
    expect(code(empty)).toBe("INVALID_ORDER");
    expect(code(await s.edit(id, { items: s.lines([s.trajeS, 0]) }))).toBe("INVALID_ORDER");
    expect(code(await s.edit(id, { items: s.lines([s.trajeS, 10000]) }))).toBe("INVALID_ORDER");
    expect(code(await s.edit(id, { items: s.lines([s.trajeS, 1.5]) }))).toBe("INVALID_ORDER");
    expect(code(await s.edit(id, { items: s.lines([s.trajeS, Number.NaN]) }))).toBe("INVALID_ORDER");
    expect(code(await s.edit(id, { items: s.lines([s.trajeS, 1], [s.trajeS, 2]) }))).toBe("INVALID_ORDER");
    expect(await itemRows(s, id)).toEqual(before);
  });
});

test("an items edit of 101 lines is refused while the largest allowed quantity is accepted", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const tooMany = Array.from({ length: 101 }, (_, index) => [index === 0 ? s.trajeS : (randomUUID() as VariantId), 1] as [VariantId, number]);
    expect(code(await s.edit(id, { items: s.lines(...tooMany) }))).toBe("INVALID_ORDER");
    const biggest = unwrap(await s.edit(id, { items: s.lines([s.trajeS, 9999]) }));
    expect(biggest.applied).toEqual(["items"]);
    expect((await s.load(id)).order.items.map((item) => item.quantity)).toEqual([9999]);
  });
});

test("an edit with no part is INVALID_INPUT and an unknown order is ORDER_NOT_FOUND", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    expect(code(await s.run(() => orders.edit({ orderId: id } as EditOrderInput, s.context)))).toBe("INVALID_INPUT");
    const base = (await s.load(id)).revisions.customer;
    expect(code(await s.run(() => orders.edit({ orderId: randomUUID() as OrderId, customer: { base, value: null } }, s.context)))).toBe("ORDER_NOT_FOUND");
  });
});

// ---- Items: what already equals the stored state is dropped ----

test("the same lines in another order or with fewer lines: the first changes nothing, the second is applied", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const same = unwrap(await s.edit(id, { items: s.lines([s.deadpool, 1], [s.trajeM, 1], [s.trajeS, 1]) }));
    expect(same.applied).toEqual([]);
    const fewer = unwrap(await s.edit(id, { items: s.lines([s.trajeS, 1], [s.trajeM, 1]) }));
    expect(fewer.applied).toEqual(["items"]);
    const other = unwrap(await s.edit(id, { items: s.lines([s.trajeS, 1], [s.deadpool, 1]) }));
    expect(other.applied).toEqual(["items"]);
    const quantity = unwrap(await s.edit(id, { items: s.lines([s.trajeS, 2], [s.deadpool, 1]) }));
    expect(quantity.applied).toEqual(["items"]);
  });
});

test("one edit raises a line, adds another and removes the third: the kept line keeps its row and the removed one disappears", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const before = await itemRows(s, id);
    const rowOf = (variantId: VariantId) => before.find((row) => row.variantId === variantId)!;
    const edited = unwrap(await s.edit(id, { items: s.lines([s.trajeS, 3], [s.deadpool, 1], [s.polo, 2]) }));
    expect(edited.order).toMatchObject({ itemsTotal: pen(3 * 89 + 120 + 20) });
    const after = await itemRows(s, id);
    expect(after.map((row) => [row.variantId, Number(row.quantity)]).sort()).toEqual([[s.trajeS, 3], [s.deadpool, 1], [s.polo, 2]].sort());
    expect(after.find((row) => row.variantId === s.trajeS)!.id).toBe(rowOf(s.trajeS).id);
    expect(after.find((row) => row.variantId === s.deadpool)!.id).toBe(rowOf(s.deadpool).id);
    expect(after.some((row) => row.variantId === s.trajeM)).toBe(false);
    expect(after.find((row) => row.variantId === s.polo)!.id).not.toBe(rowOf(s.trajeM).id);
  });
});

test("an edit of a variant that does not exist answers VARIANT_NOT_FOUND with the variant", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const ghost = randomUUID() as VariantId;
    expect(await s.edit(id, { items: s.lines([s.trajeS, 1], [ghost, 1]) })).toMatchObject({ success: false, error: { code: "VARIANT_NOT_FOUND", variantId: ghost } });
    expect((await s.load(id)).order.items).toHaveLength(3);
  });
});

test("lowering a line that stays at its tier price counts it as repriced, and a line without tiers never does", async () => {
  await inShop(async (s) => {
    const id = await s.create([[s.polo, 12], [s.deadpool, 1]]);
    const lowered = unwrap(await s.edit(id, { items: s.lines([s.polo, 11], [s.deadpool, 1]) }));
    expect(lowered.repricedLines).toBe(1);
    const raised = unwrap(await s.edit(id, { items: s.lines([s.polo, 11], [s.deadpool, 3]) }));
    expect(raised.repricedLines).toBe(0);
    const below = unwrap(await s.edit(id, { items: s.lines([s.polo, 5], [s.deadpool, 3]) }));
    expect(below.repricedLines).toBe(0);
    expect((await s.load(id)).order.items.find((item) => item.variantId === s.polo)).toMatchObject({ quantity: 5, unitPrice: pen(10) });
  });
});

// ---- Locks ----

test("a cancelled order refuses every part of an edit", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    unwrap(await s.run(() => orders.cancel(id, s.context)));
    expect(code(await s.edit(id, { items: s.lines([s.trajeS, 2]) }))).toBe("ORDER_CANCELLED");
    expect(code(await s.edit(id, { customer: { value: { name: "Marta", phone: "+51999000111" } } }))).toBe("ORDER_CANCELLED");
  });
});

test("once the order is shipped, items and delivery are locked but the customer can still change", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    await s.setDelivery(id, homeOf({ kind: "seller", userId: s.sellerId }));
    unwrap(await s.pay(id, 308));
    unwrap(await s.run(() => orders.ship(id, s.context)));
    expect(code(await s.edit(id, { items: s.lines([s.trajeS, 2]) }))).toBe("DELIVERY_LOCKED");
    const amend: DeliveryEdit = { kind: "amend", amendment: { method: "home", recipient: ana, address: "Otra 1", instructions: null } };
    expect(code(await s.edit(id, { delivery: { change: amend } }))).toBe("DELIVERY_LOCKED");
    const customer = unwrap(await s.edit(id, { customer: { value: { name: "Marta", phone: "+51999000111" } } }));
    expect(customer.applied).toEqual(["customer"]);
    expect((await s.load(id)).order.buyer).toMatchObject({ name: "Marta", phone: "+51999000111" });
  });
});

// ---- Customer ----

test("the customer edit changes when either the name or the phone differs and is dropped when both are the same", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    await s.setBuyer(id, "Ana", "+51987654321");
    expect(unwrap(await s.edit(id, { customer: { value: { name: "Ana", phone: "+51987654321" } } })).applied).toEqual([]);
    const phone = unwrap(await s.edit(id, { customer: { value: { name: "Ana", phone: "+51987654322" } } }));
    expect(phone.applied).toEqual(["customer"]);
    const name = unwrap(await s.edit(id, { customer: { value: { name: "Anita", phone: "+51987654322" } } }));
    expect(name.applied).toEqual(["customer"]);
    expect((await s.load(id)).order.buyer).toMatchObject({ name: "Anita", phone: "+51987654322" });
  });
});

test("clearing the customer of an order with no customer changes nothing, and setting one to an order with none applies it", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    expect(unwrap(await s.edit(id, { customer: { value: null } })).applied).toEqual([]);
    expect(unwrap(await s.edit(id, { customer: { value: { name: "Marta", phone: "+51999000111" } } })).applied).toEqual(["customer"]);
  });
});

// ---- Delivery: amendments keep the quote; the same replacement is dropped ----

test("an amendment of the recipient or the address of a home delivery is applied, the same one is dropped, and each field counts", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    await s.setDelivery(id, homeOf({ kind: "buyer" }));
    const amendment = (over: Partial<{ recipient: typeof ana; address: string; instructions: string | null }> = {}): DeliveryEdit =>
      ({ kind: "amend", amendment: { method: "home", recipient: ana, address: "Av. Lima 123", instructions: "Timbre roto", ...over } });
    expect(unwrap(await s.edit(id, { delivery: { change: amendment() } })).applied).toEqual([]);
    expect((await s.load(id)).order.delivery).toMatchObject({ recordedBy: { kind: "buyer" } });
    for (const over of [{ recipient: { ...ana, name: "Ana María" } }, { recipient: { ...ana, phone: "888" } }, { address: "Av. Perú 9" }, { instructions: null }]) {
      unwrap(await s.edit(id, { delivery: { change: amendment() } }));
      const changed = unwrap(await s.edit(id, { delivery: { change: amendment(over) } }));
      expect(changed.applied).toEqual(["delivery"]);
      expect(changed.order).toMatchObject({ deliveryCharge: pen(10), total: pen(308), delivery: { pricing, recordedBy: { kind: "seller", userId: s.sellerId } } });
    }
  });
});

test("an amendment adding a document to the recipient is applied and repeating it, or changing the number or the type, is judged on the document", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    await s.setDelivery(id, homeOf({ kind: "buyer" }));
    const withDocument = (document: string, type = "national_id"): DeliveryEdit => ({ kind: "amend", amendment: { method: "home", recipient: documented(document, type), address: "Av. Lima 123", instructions: "Timbre roto" } });
    expect(unwrap(await s.edit(id, { delivery: { change: withDocument("12345678") } })).applied).toEqual(["delivery"]);
    expect(unwrap(await s.edit(id, { delivery: { change: withDocument("12345678") } })).applied).toEqual([]);
    expect(unwrap(await s.edit(id, { delivery: { change: withDocument("87654321") } })).applied).toEqual(["delivery"]);
    expect(unwrap(await s.edit(id, { delivery: { change: withDocument("87654321", "foreign_id") } })).applied).toEqual(["delivery"]);
    expect(unwrap(await s.edit(id, { delivery: { change: { kind: "amend", amendment: { method: "home", recipient: ana, address: "Av. Lima 123", instructions: "Timbre roto" } } } })).applied).toEqual(["delivery"]);
  });
});

test("an amendment of another method than the stored one is refused, and so is one on an order without delivery", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const store: DeliveryEdit = { kind: "amend", amendment: { method: "store", recipient: ana } };
    expect(code(await s.edit(id, { delivery: { change: store } }))).toBe("INVALID_ORDER");
    await s.setDelivery(id, homeOf({ kind: "buyer" }));
    expect(code(await s.edit(id, { delivery: { change: store } }))).toBe("INVALID_ORDER");
    expect((await s.load(id)).order.delivery).toMatchObject({ method: "home" });
  });
});

test("an amendment of a store or agency delivery changes the recipient only and a repeat is dropped", async () => {
  await inShop(async (s) => {
    const storeId = await s.create();
    await s.setDelivery(storeId, storeOf({ kind: "buyer" }), 0);
    const renamed: DeliveryEdit = { kind: "amend", amendment: { method: "store", recipient: { ...ana, name: "Luis" } } };
    expect(unwrap(await s.edit(storeId, { delivery: { change: renamed } })).applied).toEqual(["delivery"]);
    expect(unwrap(await s.edit(storeId, { delivery: { change: renamed } })).applied).toEqual([]);

    const agencyOrder = await s.create();
    await s.setDelivery(agencyOrder, agencyOf({ kind: "buyer" }));
    const sameAgency: DeliveryEdit = { kind: "amend", amendment: { method: "agency", recipient: documented("12345678") } };
    expect(unwrap(await s.edit(agencyOrder, { delivery: { change: sameAgency } })).applied).toEqual([]);
    const other: DeliveryEdit = { kind: "amend", amendment: { method: "agency", recipient: documented("11112222") } };
    expect(unwrap(await s.edit(agencyOrder, { delivery: { change: other } })).applied).toEqual(["delivery"]);
    expect((await s.load(agencyOrder)).order.delivery).toMatchObject({ method: "agency", agency: { id: agencyId }, recipient: { identity: { document: "11112222" } } });
  });
});

/** The delivery the seller already chose, asked for again at the same price, is dropped; another author, price or destination quotes again. */
const homeSelection = (over: { address?: string; instructions?: string | null; districtCode?: string; recipient?: typeof ana } = {}) => {
  const parsed = parseRatedDeliverySelection({ method: "home", rateId: pricing.rateId, recipient: over.recipient ?? ana,
    destination: { districtCode: over.districtCode ?? "150101", address: over.address ?? "Av. Lima 123", instructions: over.instructions === undefined ? "Timbre roto" : over.instructions } });
  if (!parsed.success) throw new Error(parsed.error.message);
  return parsed.data;
};
const replaced = (selection: ReturnType<typeof homeSelection>, price = 10): DeliveryEdit => ({ kind: "replace", selection, expectedPrice: pen(price) });
const noOp = (result: Awaited<ReturnType<Shop["edit"]>>) => result.success && result.data.applied.length === 0;

test("replacing a seller-chosen home delivery with the same selection at the same price is dropped, any difference quotes again", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    await s.setDelivery(id, homeOf({ kind: "seller", userId: s.sellerId }));
    expect(noOp(await s.edit(id, { delivery: { change: replaced(homeSelection()) } }))).toBe(true);
    expect(noOp(await s.edit(id, { delivery: { change: replaced(homeSelection({ instructions: "" })) } }))).toBe(false);
    expect(noOp(await s.edit(id, { delivery: { change: replaced(homeSelection({ address: "Otra 5" })) } }))).toBe(false);
    expect(noOp(await s.edit(id, { delivery: { change: replaced(homeSelection({ recipient: { ...ana, name: "Luis" } })) } }))).toBe(false);
    expect(noOp(await s.edit(id, { delivery: { change: replaced(homeSelection(), 11) } }))).toBe(false);
    expect((await s.load(id)).order.deliveryCharge).toEqual(pen(10));
  });
});

test("replacing a buyer-chosen delivery is never dropped, even with the same selection", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    await s.setDelivery(id, homeOf({ kind: "buyer" }));
    expect(noOp(await s.edit(id, { delivery: { change: replaced(homeSelection()) } }))).toBe(false);
  });
});

test("replacing a seller-chosen store delivery with the same recipient is dropped and with another one is not", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    await s.setDelivery(id, storeOf({ kind: "seller", userId: s.sellerId }), 0);
    const store = (recipient: typeof ana): DeliveryEdit => ({ kind: "replace", selection: { method: "store", recipient }, expectedPrice: pen(0) });
    expect(noOp(await s.edit(id, { delivery: { change: store(ana) } }))).toBe(true);
    expect(noOp(await s.edit(id, { delivery: { change: store({ ...ana, phone: "777" }) } }))).toBe(false);
  });
});

test("replacing a seller-chosen agency delivery with the same agency and recipient is dropped, another agency or district is not", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    await s.setDelivery(id, agencyOf({ kind: "seller", userId: s.sellerId }));
    const agency = (over: { agencyId?: string; districtCode?: string; rateId?: string } = {}): DeliveryEdit => {
      const parsed = parseRatedDeliverySelection({ method: "agency", rateId: over.rateId ?? pricing.rateId, recipient: documented("12345678"), districtCode: over.districtCode ?? "150101", agencyId: over.agencyId ?? agencyId });
      if (!parsed.success) throw new Error(parsed.error.message);
      return { kind: "replace", selection: parsed.data, expectedPrice: pen(10) };
    };
    expect(noOp(await s.edit(id, { delivery: { change: agency() } }))).toBe(true);
    expect(noOp(await s.edit(id, { delivery: { change: agency({ agencyId: randomUUID() }) } }))).toBe(false);
    expect(noOp(await s.edit(id, { delivery: { change: agency({ districtCode: "150122" }) } }))).toBe(false);
    expect(noOp(await s.edit(id, { delivery: { change: agency({ rateId: randomUUID() }) } }))).toBe(false);
  });
});
