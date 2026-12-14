import { randomUUID } from "node:crypto";
import type { LoaderFunctionArgs } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { err } from "@shared/functional";
import { loader } from "@core/app/routes/customer-detail";
import { orders } from "@core/src/features/orders/composition";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

afterEach(() => vi.restoreAllMocks());

async function company() {
  const id = randomUUID();
  await withTenantIsolation(id, async () => await prisma.company.create({ data: { id, name: "Customer detail", country: "PE" } }));
  const customer = (data: { name: string | null; phone?: string }) => withTenantIsolation(id, async () => await prisma.customer.create({
    data: { id: randomUUID(), createdAt: new Date(), name: data.name, phone: data.phone ?? null, lastDelivery: { districtCode: "150122", address: "Av. Larco 123" } } }));
  const load = (customerId: string, query = "") => withTenantIsolation(id, async () => await loader({
    request: new Request(`http://localhost/es-PE/customers/${customerId}${query}`), params: { customerId },
    context: { get: () => ({ company: { id, country: "PE" }, user: { id: "seller" } }) } as unknown as LoaderFunctionArgs["context"],
  } as unknown as LoaderFunctionArgs));
  return { id, customer, load, cleanup: async () => await withTenantIsolation(id, async () => {
    await prisma.order.deleteMany(); await prisma.customer.deleteMany(); await prisma.company.delete({ where: { id } });
  }) };
}

test("answers 404 for another company's customer", async () => {
  const [mine, other] = [await company(), await company()];
  try {
    const foreign = await other.customer({ name: "Bruno Paz", phone: "+51977111222" });
    const empty = await mine.customer({ name: null, phone: "+51977333444" });
    const own = await mine.customer({ name: "Carla Ríos", phone: "+51977909427" });
    for (const id of [foreign.id, empty.id, "not-an-id", randomUUID()]) await expect(mine.load(id), id).rejects.toMatchObject({ status: 404 });
    expect(await mine.load(own.id)).toMatchObject({ customer: { id: own.id, name: "Carla Ríos" }, orders: { kind: "loaded", list: { total: 0 } }, base: "/es-PE/orders" });
  } finally { await mine.cleanup(); await other.cleanup(); }
});

test("loads the customer when its orders fail to load", async () => {
  const mine = await company();
  try {
    const own = await mine.customer({ name: "Carla Ríos", phone: "+51977909427" });
    vi.spyOn(orders, "listAggregates").mockResolvedValue(err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }));
    const error = vi.spyOn(log, "error");
    const data = await mine.load(own.id);
    expect(data).toMatchObject({ customer: { name: "Carla Ríos", lastDelivery: { address: "Av. Larco 123" } }, orders: { kind: "failed" } });
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "customer_detail_failed", stage: "orders", errorCode: "PERSISTENCE_UNAVAILABLE", customerId: own.id }), "customer_detail_failed");
  } finally { await mine.cleanup(); }
});
