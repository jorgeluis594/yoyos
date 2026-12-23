import { randomUUID } from "node:crypto";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { err } from "@shared/functional";
import { action, loader } from "@core/app/routes/customer-detail";
import * as repository from "@core/src/features/customers/infrastructure/customer-repository";
import { orders } from "@core/src/features/orders/composition";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

afterEach(() => vi.restoreAllMocks());

async function company() {
  const id = randomUUID();
  await withTenantIsolation(id, async () => await prisma.company.create({ data: { id, name: "Customer detail", country: "PE" } }));
  const customer = (data: { name: string | null; phone?: string }) => withTenantIsolation(id, async () => await prisma.customer.create({
    data: { id: randomUUID(), createdAt: new Date(), name: data.name, phone: data.phone ?? null, lastDelivery: { districtCode: "150122", address: "Av. Larco 123" } } }));
  const load = (customerId: string, query = "") => withTenantIsolation(id, async () => await loader({
    request: new Request(`http://localhost/es-PE/customers/${customerId}${query}`), params: { customerId },
    context: { get: () => ({ company: { id, country: "PE" }, user: { id: "seller" }, permissions: permissionsOf("admin") }) } as unknown as LoaderFunctionArgs["context"],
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

test("maps the edit action's outcomes to their statuses", async () => {
  const mine = await company();
  const other = await company();
  try {
    const carla = await mine.customer({ name: "Carla Ríos", phone: "+51977909427" });
    const rosa = await mine.customer({ name: "Rosa Díaz", phone: "+51988114567" });
    const foreign = await other.customer({ name: "Bruno Paz", phone: "+51977111222" });
    const revisionOf = async (id: string) => ((await mine.load(id)) as { customer: { revision: string } }).customer.revision;
    const send = (customerId: string, body: unknown) => withTenantIsolation(mine.id, async () => {
      const result = await action({ request: new Request(`http://localhost/es-PE/customers/${customerId}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
        params: { customerId }, context: { get: () => ({ company: { id: mine.id, country: "PE" }, user: { id: "seller" }, permissions: permissionsOf("admin") }) } } as unknown as ActionFunctionArgs) as { init: { status: number }; data: { kind: string } };
      return { status: result.init.status, kind: result.data.kind, data: result.data };
    });
    const revision = await revisionOf(carla.id);
    expect(await send(carla.id, { revision, name: "Carla R. Ríos" })).toMatchObject({ status: 200, kind: "saved", data: { customer: { name: "Carla R. Ríos" } } });
    expect(await send(carla.id, { revision, name: "Otro" })).toMatchObject({ status: 409, kind: "changed", data: { customer: { name: "Carla R. Ríos" } } });
    const fresh = await revisionOf(carla.id);
    expect(await send(carla.id, { revision: fresh, phone: "+51988114567" })).toMatchObject({ status: 409, kind: "taken", data: { phoneOwner: { id: rosa.id, name: "Rosa Díaz" }, documentOwner: null } });
    expect(await send(carla.id, { revision: fresh, name: "" })).toMatchObject({ status: 400, kind: "invalid", data: { fields: ["name"] } });
    expect(await send(carla.id, { revision: fresh, phone: null })).toMatchObject({ status: 400, kind: "invalid", data: { fields: ["identifier"] } });
    expect(await send(carla.id, { nope: true })).toMatchObject({ status: 400, kind: "invalid" });
    expect(await send(foreign.id, { revision: fresh, name: "Hack" })).toMatchObject({ status: 404, kind: "not_found" });
    expect(await send("not-an-id", { revision: fresh })).toMatchObject({ status: 404, kind: "not_found" });
    vi.spyOn(repository, "lockIdentity").mockResolvedValue(err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }));
    expect(await send(carla.id, { revision: fresh, name: "Carla" })).toMatchObject({ status: 503, kind: "unavailable" });
  } finally { vi.restoreAllMocks(); await mine.cleanup(); await other.cleanup(); }
});
