import { err, ok } from "@shared/functional";
import { createLoadOrderDetail } from "@mobile/features/orders/application/load-order-detail";

const orderId = "00000000-0000-4000-8000-000000000003";
const paymentId = "00000000-0000-4000-8000-000000000010";
const order = { id: orderId } as never;

test("loads the order aggregate and payment names in parallel on every refresh", async () => {
  const started: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const load = createLoadOrderDetail({
    getAggregate: async () => { started.push("aggregate"); await gate; return ok(order); },
    getPaymentMethods: async () => { started.push("names"); await gate; return ok({ payments: [{ paymentId, kind: "cash", paymentMethod: { id: orderId, name: "Efectivo" } }] }); },
  });
  const loading = load(orderId);
  expect(started).toEqual(["aggregate", "names"]);
  release();
  const detail = await loading;
  expect(detail).toMatchObject({ success: true });
  expect(detail.success && detail.data.names?.get(paymentId)).toEqual({ kind: "cash", name: "Efectivo" });
});

test("a names failure never fails the load", async () => {
  const load = createLoadOrderDetail({ getAggregate: async () => ok(order), getPaymentMethods: async () => err({ code: "NETWORK_ERROR", message: "off" }) });
  expect(await load(orderId)).toEqual({ success: true, data: { order, names: null } });
});

test("an order failure fails the load", async () => {
  const load = createLoadOrderDetail({ getAggregate: async () => err({ code: "ORDER_NOT_FOUND", message: "x" }), getPaymentMethods: async () => ok({ payments: [] }) });
  expect(await load(orderId)).toMatchObject({ success: false, error: { code: "ORDER_NOT_FOUND" } });
});
