import { err, ok } from "@shared/functional";
import { createOrderApi } from "@mobile/features/orders/infrastructure/order-api";
import type { TransportError } from "@mobile/shared/application/transport-error";
import { emptyReview, reviewChange } from "@mobile/features/orders/testing/order-review-fixtures";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("order API sends only validated creation fields and validates the reply", async () => {
  const calls: [string, RequestInit | undefined][] = [];
  const api = createOrderApi(async (path, init) => { calls.push([path, init]); return ok({ unexpected: true }); });
  const input = { id: id(1), items: [{ variantId: id(2), quantity: 2 }] };
  expect(await api.create(input)).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
  expect(calls).toHaveLength(1);
  expect(calls[0][0]).toBe("/api/orders");
  expect(JSON.parse(String(calls[0][1]?.body))).toEqual(input);
  expect(await api.create({ ...input, items: [] })).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(calls).toHaveLength(1);
  const complete = { ...input, payment: { method: "digital_wallet" }, delivery: { method: "handover" } } as const;
  await api.create(complete);
  expect(calls[1][0]).toBe("/api/orders");
  expect(JSON.parse(String(calls[1][1]?.body))).toEqual(complete);
});

test.each(["home", "agency", "store"] as const)("creation refuses obsolete %s delivery before HTTP", async (method) => {
  const request = jest.fn(async () => ok({ unexpected: true }));
  const api = createOrderApi(request);
  const recipient = { name: "Ana", phone: "999", identity: { kind: "document" as const, documentType: "national_id" as const, document: "00123456" } };
  const delivery = method === "home" ? { method, recipient, destination: { address: "Street", district: "Lima", instructions: null } }
    : method === "agency" ? { method, recipient, courierId: id(4), agency: "Old agency" } : { method, recipient };
  for (const obsoleteCharge of [true, false]) {
    expect(await api.create({ id: id(1), items: [{ variantId: id(2), quantity: 1 }],
      delivery: { delivery, obsoleteCharge } } as unknown as Parameters<typeof api.create>[0])).toMatchObject({ error: { code: "INVALID_INPUT" } });
  }
  expect(request).not.toHaveBeenCalled();
});

test("order API preserves matching business errors and rejects mismatched status or operation", async () => {
  const stock = { code: "INSUFFICIENT_STOCK", error: "No stock", issues: [{ field: "items", reason: "STOCK", variantId: id(2) }] };
  const api = createOrderApi(async () => err({ code: "API_ERROR", message: "API error", http: { status: 409, body: stock } }));
  expect(await api.create({ id: id(1), items: [{ variantId: id(2), quantity: 1 }] }))
    .toMatchObject({ success: false, error: { code: "INSUFFICIENT_STOCK", issues: stock.issues } });
  expect(await api.get(id(1))).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
  const wrongStatus = createOrderApi(async () => err({ code: "API_ERROR", message: "API error", http: { status: 404, body: stock } }));
  expect(await wrongStatus.create({ id: id(1), items: [{ variantId: id(2), quantity: 1 }] }))
    .toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
});

test("order error schemas preserve transport failures and the checkout status exception", async () => {
  const failures: { error: TransportError; getCode: string; checkoutCode: string }[] = [
    { error: { code: "NETWORK_ERROR", message: "Offline" }, getCode: "NETWORK_ERROR", checkoutCode: "NETWORK_ERROR" },
    { error: { code: "SERVER_ERROR", message: "Unavailable", http: { status: 502, body: "Bad gateway" } },
      getCode: "SERVER_ERROR", checkoutCode: "SERVER_ERROR" },
    { error: { code: "API_ERROR", message: "Unknown", http: { status: 400, body: { code: "UNKNOWN", error: "Unknown" } } },
      getCode: "INVALID_RESPONSE", checkoutCode: "INVALID_RESPONSE" },
    { error: { code: "API_ERROR", message: "Invalid", http: { status: 400, body: { code: "INVALID_INPUT", error: "Invalid" } } },
      getCode: "INVALID_INPUT", checkoutCode: "INVALID_RESPONSE" },
    { error: { code: "API_ERROR", message: "Invalid", http: { status: 422, body: { code: "INVALID_INPUT", error: "Invalid" } } },
      getCode: "INVALID_RESPONSE", checkoutCode: "INVALID_INPUT" },
    { error: { code: "SERVER_ERROR", message: "Failed", http: { status: 502, body: { code: "INTERNAL_ERROR", error: "Failed" } } },
      getCode: "INVALID_RESPONSE", checkoutCode: "INVALID_RESPONSE" },
    { error: { code: "API_ERROR", message: "Invalid", http: { status: 404, body: { code: "ORDER_NOT_FOUND", error: "Missing", issues: "bad" } } },
      getCode: "INVALID_RESPONSE", checkoutCode: "INVALID_RESPONSE" },
  ];
  for (const { error, getCode, checkoutCode } of failures) {
    const api = createOrderApi(async () => err(error));
    expect(await api.get(id(1))).toMatchObject({ success: false, error: { code: getCode } });
    expect(await api.enableCheckout(id(1))).toMatchObject({ success: false, error: { code: checkoutCode } });
  }
});

test("order API reads mixed summaries and validates complete aggregate states", async () => {
  const total = { amount: 10, currency: "PEN" as const };
  const zero = { amount: 0, currency: "PEN" as const };
  const summary = { number: 1001, id: id(1), buyerContact: null, buyer: null, source: "manual", toReview: false, checkoutEnabledAt: null, checkoutConfirmedAt: null, scheduledDispatchDate: null, shippedAt: null, sellerId: "seller",
    createdAt: "2026-09-29T12:00:00.000Z", deliveredAt: null, completedAt: null, status: "active", paymentStatus: "pending",
    deliveryStatus: "pending", stockDeducted: false, total, balanceDue: total };
  const { toReview: _toReview, ...aggregateBase } = summary;
  const order = { ...aggregateBase, deliveredBy: null, shippedByVoucher: null, revisions: { items: "A".repeat(43) }, taxSubmissionLock: null, cancelledAt: null, stockDeductedAt: null, stockDue: null, companyId: id(2), paidAmount: zero, balanceDue: total, overpaidAmount: zero,
    cancelled: false, delivery: null, payments: [], itemsTotal: total, deliveryCost: zero, deliveryCharge: zero, extraFeeCharge: zero,
    items: [{ id: id(3), variantId: id(4), productName: "Item", variantAttributes: {}, sku: null,
      quantity: 1, unitPrice: total, subtotal: total, mentionedPrice: null }] };
  const paths: string[] = [];
  const api = createOrderApi(async (path) => { paths.push(path); return ok(path.includes("/mixed?")
    ? { items: [summary], page: 1, pageSize: 20, total: 1 }
    : path.endsWith("/payments") ? { order } : order); });
  expect(await api.listAggregates({ page: 1, customer: "all" })).toMatchObject({ success: true,
    data: { items: [{ id: id(1), status: "active" }] } });
  expect(await api.getAggregate(id(1))).toMatchObject({ success: true, data: { id: id(1), payments: [] } });
  expect(await api.create({ id: id(1), items: [{ variantId: id(4), quantity: 1 }] }))
    .toMatchObject({ success: true, data: { status: "active" } });
  expect(await api.registerPayment(id(1), { paymentId: id(5), amount: total, method: "digital_wallet", deductStockIfPartial: false }))
    .toMatchObject({ success: true, data: { order: { stockDue: null } } });
  expect(paths).toEqual(["/api/orders/mixed?page=1&customer=all", `/api/orders/${id(1)}/aggregate`,
    "/api/orders", `/api/orders/${id(1)}/payments`]);
  expect(await api.registerPayment(id(1), { paymentId: "bad", amount: total, method: "digital_wallet", deductStockIfPartial: false }))
    .toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(paths).toHaveLength(4);
  const bad = createOrderApi(async () => ok({ ...order, stockDeducted: "yes" }));
  expect(await bad.getAggregate(id(1))).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
});

test("the aggregate carries the tax submission lock status, and an invalid or missing lock is an invalid response", async () => {
  const total = { amount: 10, currency: "PEN" as const };
  const zero = { amount: 0, currency: "PEN" as const };
  const order = { number: 1001, id: id(1), buyerContact: null, buyer: null, source: "manual", checkoutEnabledAt: null, checkoutConfirmedAt: null, scheduledDispatchDate: null, shippedAt: null, sellerId: "seller",
    createdAt: "2026-09-29T12:00:00.000Z", deliveredAt: null, deliveredBy: null, shippedByVoucher: null, completedAt: null, status: "active", paymentStatus: "pending", deliveryStatus: "pending", stockDeducted: false,
    revisions: { items: "A".repeat(43) }, taxSubmissionLock: null, cancelledAt: null, stockDeductedAt: null, stockDue: null, companyId: id(2), paidAmount: zero, balanceDue: total, overpaidAmount: zero,
    cancelled: false, delivery: null, payments: [], itemsTotal: total, deliveryCost: zero, deliveryCharge: zero, extraFeeCharge: zero, total,
    items: [{ id: id(3), variantId: id(4), productName: "Item", variantAttributes: {}, sku: null, quantity: 1, unitPrice: total, subtotal: total, mentionedPrice: null }] };
  const read = (value: unknown) => createOrderApi(async () => ok(value)).getAggregate(id(1));
  for (const status of ["issued", "in_doubt"]) expect(await read({ ...order, taxSubmissionLock: { status } })).toMatchObject({ success: true, data: { taxSubmissionLock: { status } } });
  expect(await read(order)).toMatchObject({ success: true, data: { taxSubmissionLock: null } });
  // A core that does not send who delivered or shipped is still read.
  const { deliveredBy: _by, shippedByVoucher: _voucher, ...older } = order;
  expect(await read(older)).toMatchObject({ success: true, data: { id: id(1) } });
  const { taxSubmissionLock: _missing, ...withoutLock } = order;
  for (const bad of [withoutLock, { ...order, taxSubmissionLock: { status: "x" } }, { ...order, taxSubmissionLock: { saleDocumentId: id(9), status: "issued" } }])
    expect(await read(bad)).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
});

test("the aggregate parses the buyer contact and refuses a phone without plus sign", async () => {
  const total = { amount: 10, currency: "PEN" as const };
  const zero = { amount: 0, currency: "PEN" as const };
  const order = { number: 1001, id: id(1), buyerContact: null, buyer: null, source: "manual", checkoutEnabledAt: null, checkoutConfirmedAt: null, scheduledDispatchDate: null, shippedAt: null, sellerId: "seller",
    createdAt: "2026-09-29T12:00:00.000Z", deliveredAt: null, deliveredBy: null, shippedByVoucher: null, completedAt: null, status: "active", paymentStatus: "pending", deliveryStatus: "pending", stockDeducted: false,
    revisions: { items: "A".repeat(43) }, taxSubmissionLock: null, cancelledAt: null, stockDeductedAt: null, stockDue: null, companyId: id(2), paidAmount: zero, balanceDue: total, overpaidAmount: zero,
    cancelled: false, delivery: null, payments: [], itemsTotal: total, deliveryCost: zero, deliveryCharge: zero, extraFeeCharge: zero, total,
    items: [{ id: id(3), variantId: id(4), productName: "Item", variantAttributes: {}, sku: null, quantity: 1, unitPrice: total, subtotal: total, mentionedPrice: null }] };
  const read = (value: unknown) => createOrderApi(async () => ok(value)).getAggregate(id(1));
  const contact = { phone: "+51987654321", username: "carla.rios" };
  expect(await read({ ...order, buyerContact: contact })).toMatchObject({ success: true, data: { buyerContact: contact } });
  expect(await read({ ...order, buyerContact: { phone: null, username: null } })).toMatchObject({ success: true, data: { buyerContact: { phone: null, username: null } } });
  expect(await read({ ...order, buyerContact: { ...contact, phone: "51987654321" } })).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
});

test("delivery API rejects forged snapshots and preserves applicable errors with no retries", async () => {
  const input = { delivery: { method: "store" as const, recipient: { name: "Ana", phone: "999", identity: { kind: "absent" as const } } }, expectedPrice: { amount: 0, currency: "PEN" as const } };
  const request = jest.fn(async () => err({ code: "API_ERROR" as const, message: "Failed", http: { status: 422, body: { code: "DELIVERY_METHOD_DISABLED", error: "Disabled" } } }));
  const api = createOrderApi(request);
  expect(await api.setDelivery(id(1), { ...input, delivery: { ...input.delivery, recordedBy: { kind: "buyer" } } } as typeof input))
    .toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(request).not.toHaveBeenCalled();
  for (const obsoleteCharge of [true, false]) {
    expect(await api.setDelivery(id(1), { ...input, obsoleteCharge } as typeof input)).toMatchObject({ error: { code: "INVALID_INPUT" } });
    expect(await api.setDelivery(id(1), { delivery: input.delivery, obsoleteCharge } as unknown as typeof input)).toMatchObject({ error: { code: "INVALID_INPUT" } });
  }
  expect(request).not.toHaveBeenCalled();
  expect(await api.setDelivery(id(1), input)).toMatchObject({ success: false, error: { code: "DELIVERY_METHOD_DISABLED" } });
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith(`/api/orders/${id(1)}/delivery`, { method: "PUT", headers: { "content-type": "application/json", "x-order-discounts": "1", "x-delivery-dispatch": "1", "x-order-in-store": "1", "x-order-chat-additions": "1", "x-order-fulfillment-authors": "1" }, body: JSON.stringify(input) });
  const mismatch = createOrderApi(async () => err({ code: "API_ERROR", message: "Failed", http: { status: 409, body: { code: "DELIVERY_METHOD_DISABLED", error: "Disabled" } } }));
  expect(await mismatch.setDelivery(id(1), input)).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
});

test("delivery API validates the complete authored snapshot and updated aggregate identity", async () => {
  const total = { amount: 10, currency: "PEN" as const };
  const zero = { amount: 0, currency: "PEN" as const };
  const delivery = { method: "store" as const, recipient: { name: "Ana", phone: "999", identity: { kind: "absent" as const } },
    pickupPoint: { name: "Store", address: "Lima", instructions: null }, settingsVersion: 1, recordedBy: { kind: "seller" as const, userId: "current-editor" } };
  const input = { delivery: { method: "store" as const, recipient: delivery.recipient }, expectedPrice: zero };
  const order = { revisions: { items: "A".repeat(43) }, taxSubmissionLock: null, id: id(1), companyId: id(2), sellerId: "original-seller", number: 1001, buyerContact: null, buyer: null, source: "manual", checkoutEnabledAt: null, checkoutConfirmedAt: null, scheduledDispatchDate: null, shippedAt: null, deliveredAt: null, deliveredBy: null, shippedByVoucher: null, createdAt: "2026-10-05T12:00:00.000Z", completedAt: null, cancelledAt: null, stockDeductedAt: null,
    status: "active", paymentStatus: "pending", deliveryStatus: "pending", stockDeducted: false, stockDue: null, total, paidAmount: zero, balanceDue: total, overpaidAmount: zero,
    cancelled: false, delivery, payments: [], itemsTotal: total, deliveryCost: { amount: 3, currency: "PEN" }, deliveryCharge: zero, extraFeeCharge: zero,
    items: [{ id: id(3), variantId: id(4), productName: "Item", variantAttributes: {}, sku: null, quantity: 1, unitPrice: total, subtotal: total, mentionedPrice: null }] };
  expect(await createOrderApi(async () => ok(order)).get(id(1))).toMatchObject({ success: true, data: { delivery, total } });
  const ratedPickup = { delivery: input.delivery, expectedPrice: zero };
  expect(await createOrderApi(async () => ok(order)).setDelivery(id(1), ratedPickup)).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  expect(await createOrderApi(async () => ok({ ...order, delivery: { ...delivery, settingsVersion: 2 } })).setDelivery(id(1), ratedPickup))
    .toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  expect(await createOrderApi(async () => ok({ ...order, deliveryCost: zero, delivery: { ...delivery, settingsVersion: 2 } })).setDelivery(id(1), ratedPickup))
    .toMatchObject({ success: true });
  const ratedHome = { delivery: { method: "home" as const, recipient: delivery.recipient, rateId: id(5),
    destination: { districtCode: "150122", address: "Street", instructions: null } }, expectedPrice: { amount: 8, currency: "PEN" as const } };
  const homeSnapshot = { method: "home", recipient: delivery.recipient, recordedBy: delivery.recordedBy,
    pricing: { rateId: id(5), quotationId: id(6), optionId: id(7), settingsVersion: 2, deliveryPayment: "prepaid" as const, extraFee: null },
    destination: { country: "PE", districtCode: "150122", district: "MIRAFLORES", province: "LIMA METROPOLITANA", department: "LIMA", address: "Street", instructions: null } };
  const homeOrder = { ...order, delivery: homeSnapshot, deliveryCost: ratedHome.expectedPrice, deliveryCharge: ratedHome.expectedPrice,
    total: { amount: 18, currency: "PEN" }, balanceDue: { amount: 18, currency: "PEN" } };
  expect(await createOrderApi(async () => ok(homeOrder)).setDelivery(id(1), ratedHome)).toMatchObject({ success: true });
  for (const wrong of [{ ...homeOrder, deliveryCharge: zero }, { ...homeOrder, deliveryCost: zero },
    { ...homeOrder, deliveryCharge: { amount: 8, currency: "USD" } }]) {
    expect(await createOrderApi(async () => ok(wrong)).setDelivery(id(1), ratedHome)).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  }
  const destinationOrder = { ...homeOrder, delivery: { ...homeSnapshot, pricing: { ...homeSnapshot.pricing, deliveryPayment: "at_destination" as const, extraFee: null } },
    deliveryCharge: zero, total: { amount: 10, currency: "PEN" }, balanceDue: { amount: 10, currency: "PEN" } };
  // The price is the cost: a rate paid at destination is accepted with no charge, and only then.
  expect(await createOrderApi(async () => ok(destinationOrder)).setDelivery(id(1), ratedHome)).toMatchObject({ success: true });
  expect(await createOrderApi(async () => ok({ ...destinationOrder, deliveryCost: zero })).setDelivery(id(1), ratedHome)).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  expect(await createOrderApi(async () => ok({ ...destinationOrder, deliveryCharge: ratedHome.expectedPrice })).setDelivery(id(1), ratedHome)).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  // A rate the seller saw without price: the order stores no cost and charges nothing.
  const ratedUnpriced = { ...ratedHome, expectedPrice: null };
  expect(await createOrderApi(async () => ok({ ...destinationOrder, deliveryCost: null })).setDelivery(id(1), ratedUnpriced)).toMatchObject({ success: true });
  expect(await createOrderApi(async () => ok(destinationOrder)).setDelivery(id(1), ratedUnpriced)).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  expect(await createOrderApi(async () => ok({ ...destinationOrder, deliveryCost: null, deliveryCharge: ratedHome.expectedPrice })).setDelivery(id(1), ratedUnpriced)).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  const fee = (payment: "prepaid" | "at_destination") => ({ name: "Embalaje", amount: { amount: 5, currency: "PEN" as const }, payment });
  const withFee = (payment: "prepaid" | "at_destination", charge: number) => ({ ...homeOrder, delivery: { ...homeSnapshot, pricing: { ...homeSnapshot.pricing, extraFee: fee(payment) } },
    extraFeeCharge: { amount: charge, currency: "PEN" }, total: { amount: 18 + charge, currency: "PEN" } });
  // The fee charge is the fee amount when it is prepaid and zero when it is paid at destination, as core computes it.
  expect(await createOrderApi(async () => ok(withFee("prepaid", 5))).setDelivery(id(1), ratedHome)).toMatchObject({ success: true });
  expect(await createOrderApi(async () => ok(withFee("at_destination", 0))).setDelivery(id(1), ratedHome)).toMatchObject({ success: true });
  for (const wrong of [withFee("prepaid", 0), withFee("at_destination", 5), withFee("prepaid", 4)])
    expect(await createOrderApi(async () => ok(wrong)).setDelivery(id(1), ratedHome)).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  for (const wrong of [{ ...homeSnapshot, pricing: { ...homeSnapshot.pricing, rateId: id(8) } },
    { ...homeSnapshot, destination: { ...homeSnapshot.destination, districtCode: "040110" } }]) {
    expect(await createOrderApi(async () => ok({ ...homeOrder, delivery: wrong })).setDelivery(id(1), ratedHome))
      .toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  }
  for (const operation of ["ship", "deliver"] as const) {
    const fulfilled = { ...order, paymentStatus: "paid", paidAmount: total, balanceDue: zero, stockDeducted: true,
      deliveryStatus: operation === "ship" ? "shipped" : "delivered",
      deliveredAt: operation === "ship" ? null : order.createdAt, completedAt: operation === "ship" ? null : order.createdAt,
      status: operation === "ship" ? "active" : "completed" };
    expect(await createOrderApi(async () => ok(fulfilled))[operation](id(1))).toEqual(ok(fulfilled));
    for (const invalid of [{ ...fulfilled, id: id(5) }, { ...fulfilled, deliveryStatus: "pending" }]) {
      expect(await createOrderApi(async () => ok(invalid))[operation](id(1))).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
    }
  }
  for (const invalid of [{ ...order, id: id(5) }, { ...order, delivery: null }, { ...order, delivery: { ...delivery, recordedBy: undefined } }, { ...order, delivery: { ...delivery, pickupPoint: undefined } }]) {
    expect(await createOrderApi(async () => ok(invalid)).setDelivery(id(1), input)).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
  }
});

test("checkout link adapter validates IDs, responses and operation-specific failures", async () => {
  const calls: string[] = [];
  const url = `https://shop.example/checkout/${id(2)}`;
  const api = createOrderApi(async (path) => { calls.push(path); return ok({ url }); });
  expect(await api.enableCheckout("1001")).toMatchObject({ error: { code: "INVALID_INPUT" } });
  expect(calls).toEqual([]);
  expect(await api.enableCheckout(id(1))).toEqual(ok({ url }));
  expect(calls).toEqual([`/api/orders/${id(1)}/checkout-link`]);
  expect(await createOrderApi(async () => ok({ url: "bad" })).enableCheckout(id(1))).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  for (const [code, status] of [["ORDER_CANCELLED", 409], ["SUBDOMAIN_REQUIRED", 409], ["ORDER_NOT_FOUND", 404], ["INVALID_INPUT", 422]] as const) {
    const failed = createOrderApi(async () => err({ code: "API_ERROR", message: "failure", http: { status, body: { code, error: "Rejected" } } }));
    expect(await failed.enableCheckout(id(1))).toMatchObject({ error: { code } });
  }
});

test.each(["ship", "deliver"] as const)("%s validates IDs, sends no payment data and preserves fulfillment failures", async operation => {
  const request = jest.fn(async () => ok({ unexpected: true }));
  const api = createOrderApi(request);
  expect(await api[operation]("bad")).toMatchObject({ error: { code: "INVALID_INPUT" } });
  expect(request).not.toHaveBeenCalled();
  expect(await api[operation](id(1))).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  expect(request).toHaveBeenCalledWith(`/api/orders/${id(1)}/${operation}`, { method: "POST", headers: { "x-order-discounts": "1", "x-delivery-dispatch": "1", "x-order-in-store": "1", "x-order-chat-additions": "1", "x-order-fulfillment-authors": "1" } });
  for (const code of ["PAYMENT_REQUIRED", "STOCK_NOT_DEDUCTED", "ORDER_CANCELLED", "INVALID_TRANSITION"] as const) {
    const failed = createOrderApi(async () => err({ code: "API_ERROR", message: "Failed", http: { status: 409, body: { code, error: "Rejected" } } }));
    expect(await failed[operation](id(1))).toMatchObject({ error: { code } });
    const wrongStatus = createOrderApi(async () => err({ code: "API_ERROR", message: "Failed", http: { status: 422, body: { code, error: "Rejected" } } }));
    expect(await wrongStatus[operation](id(1))).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  }
});

test("rated assignment sends the rate and reviewed price and preserves typed price conflicts", async () => {
  const input = { delivery: { method: "home", rateId: id(5), recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } },
    destination: { districtCode: "150122", address: "Street", instructions: null } }, expectedPrice: { amount: 8, currency: "PEN" } } as const;
  const calls: [string, RequestInit | undefined][] = [];
  const currentPrice = { amount: 10, currency: "PEN" };
  const api = createOrderApi(async (path, init) => { calls.push([path, init]); return err({ code: "API_ERROR", message: "API error",
    http: { status: 409, body: { code: "TOTAL_CHANGED", error: "Review price", currentPrice } } }); });
  expect(await api.setDelivery(id(1), input)).toEqual(err({ code: "TOTAL_CHANGED", message: "Review price", currentPrice }));
  expect(calls[0][0]).toBe(`/api/orders/${id(1)}/delivery`);
  expect(JSON.parse(String(calls[0][1]?.body))).toEqual(input);
  const wrong = createOrderApi(async () => err({ code: "API_ERROR", message: "Error", http: { status: 422,
    body: { code: "TOTAL_CHANGED", error: "Review price", currentPrice } } }));
  expect(await wrong.setDelivery(id(1), input)).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
  expect(await api.get(id(1))).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
  const incomplete = createOrderApi(async () => err({ code: "API_ERROR", message: "Error", http: { status: 409,
    body: { code: "TOTAL_CHANGED", error: "Review price" } } }));
  expect(await incomplete.setDelivery(id(1), input)).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
  const creation = { id: id(1), items: [{ variantId: id(2), quantity: 1 }], delivery: input };
  expect(await api.create(creation)).toMatchObject({ success: false, error: { code: "TOTAL_CHANGED", currentPrice } });
  expect(JSON.parse(String(calls[2][1]?.body))).toEqual(creation);
});


test("catalog recovery loads explicit variant IDs and rejects malformed or duplicate IDs before HTTP", async () => {
  const paths: string[] = [];
  const api = createOrderApi(async path => { paths.push(path); return ok([]); });
  expect(await api.findCatalog([id(1), id(2)])).toEqual(ok([]));
  expect(paths).toEqual([`/api/orders/catalog?${new URLSearchParams({ variantIds: [id(1), id(2)].join(",") })}`]);
  for (const ids of [[], ["invalid"], [id(1), id(1)]])
    expect(await api.findCatalog(ids)).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(paths).toHaveLength(1);
});


function cancellationFixture() {
  const total = { amount: 10, currency: "PEN" as const };
  const zero = { amount: 0, currency: "PEN" as const };
  return { revisions: { items: "A".repeat(43) }, taxSubmissionLock: null, id: id(1), companyId: id(2), sellerId: "seller", number: 1001, buyerContact: null, buyer: null, source: "manual",
    checkoutEnabledAt: null, checkoutConfirmedAt: null, scheduledDispatchDate: null, shippedAt: null, deliveredAt: null, deliveredBy: null, shippedByVoucher: null, completedAt: null, cancelledAt: null, stockDeductedAt: null,
    createdAt: "2026-10-05T12:00:00.000Z", status: "cancelled", paymentStatus: "pending",
    deliveryStatus: "pending", cancelled: true, stockDeducted: true, stockDue: null, delivery: null, payments: [],
    total, paidAmount: zero, balanceDue: total, overpaidAmount: zero, itemsTotal: total, deliveryCost: zero, deliveryCharge: zero, extraFeeCharge: zero,
    items: [{ id: id(3), variantId: id(4), productName: "Item", variantAttributes: {}, sku: null, quantity: 1, unitPrice: total, subtotal: total, mentionedPrice: null }] };
}

test("cancellation validates ID and complete state then exposes only the application projection", async () => {
  const order = cancellationFixture();
  const request = jest.fn(async () => ok(order));
  const api = createOrderApi(request);
  expect(await api.cancel("bad")).toMatchObject({ error: { code: "INVALID_INPUT" } });
  expect(request).not.toHaveBeenCalled();
  const projection = { id: id(1), status: "cancelled", cancelled: true, deliveryStatus: "pending", stockDeducted: true, deliveredAt: null, completedAt: null };
  expect(await api.cancel(id(1))).toEqual(ok(projection));
  expect(request).toHaveBeenCalledWith(`/api/orders/${id(1)}/cancel`, { method: "POST", headers: { "x-order-discounts": "1", "x-delivery-dispatch": "1", "x-order-in-store": "1", "x-order-chat-additions": "1", "x-order-fulfillment-authors": "1" } });
  expect(await api.readCancellationState(id(1))).toEqual(ok(projection));
  expect(await createOrderApi(async () => ok({ ...order, stockDeducted: false })).cancel(id(1))).toEqual(ok({ ...projection, stockDeducted: false }));
  for (const invalid of [{ ...order, id: id(5) }, { ...order, cancelled: false }, { ...order, status: "active" },
    { ...order, deliveryStatus: "shipped" }, { ...order, deliveredAt: order.createdAt }, { ...order, completedAt: order.createdAt },
    { ...order, stockDeducted: "yes" }, { ...order, payments: undefined }]) {
    expect(await createOrderApi(async () => ok(invalid)).cancel(id(1))).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  }
  for (const invalid of [{ ...order, id: id(5) }, { ...order, status: "active" }, { ...order, deliveryStatus: "shipped" }]) {
    expect(await createOrderApi(async () => ok(invalid)).readCancellationState(id(1))).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  }
});

test("delivering keeps the INSUFFICIENT_STOCK code instead of an invalid response", async () => {
  const api = createOrderApi(async () => err({ code: "API_ERROR", message: "Failed", http: { status: 409, body: { code: "INSUFFICIENT_STOCK", error: "No stock" } } }));
  expect(await api.deliver(id(1))).toMatchObject({ success: false, error: { code: "INSUFFICIENT_STOCK" } });
});

test("cancellation errors must match both HTTP status and the operation", async () => {
  for (const [code, status] of [["INVALID_INPUT", 400], ["ORDER_NOT_FOUND", 404], ["INVALID_TRANSITION", 409],
    ["INVALID_ORDER", 422], ["INVALID_PAYMENT", 422], ["CURRENCY_MISMATCH", 422], ["INTERNAL_ERROR", 500]] as const) {
    const failure = (responseStatus: number) => createOrderApi(async () => err({ code: "API_ERROR", message: "Failed", http: { status: responseStatus, body: { code, error: "Rejected" } } }));
    expect(await failure(status).cancel(id(1))).toMatchObject({ error: { code: code === "INTERNAL_ERROR" ? "SERVER_ERROR" : code } });
    expect(await failure(status + 10).cancel(id(1))).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  }
  for (const code of ["INSUFFICIENT_STOCK", "ORDER_CANCELLED", "UNKNOWN"] as const) {
    const api = createOrderApi(async () => err({ code: "API_ERROR", message: "Failed", http: { status: 409, body: { code, error: "Rejected" } } }));
    expect(await api.cancel(id(1))).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  }
});


test("cancellation adapter retains transport failures and session boundaries", async () => {
  for (const code of ["NETWORK_ERROR", "SERVER_ERROR", "SERVICE_UNAVAILABLE", "RATE_LIMITED", "UNAUTHENTICATED", "COMPANY_REQUIRED", "INVALID_COMPANY", "OPERATION_CANCELLED", "SECURE_STORAGE_ERROR"] as const) {
    const failure = { code, message: "Unavailable" };
    const api = createOrderApi(async () => err(failure));
    expect(await api.cancel(id(1))).toEqual(err(failure));
    expect(await api.readCancellationState(id(1))).toEqual(err(failure));
  }
});


test.each([401, 403])("cancellation treats HTTP %s as an authorization failure even with an unknown body", async status => {
  const api = createOrderApi(async () => err({ code: "API_ERROR", message: "Access rejected", http: { status, body: { code: "EMAIL_VERIFICATION_REQUIRED", error: "Access rejected" } } }));
  expect(await api.cancel(id(1))).toEqual(err({ code: "UNAUTHENTICATED", message: "Access rejected" }));
  expect(await api.readCancellationState(id(1))).toEqual(err({ code: "UNAUTHENTICATED", message: "Access rejected" }));
});

test("order API patches shipping only with a valid body and order ID", async () => {
  const request = jest.fn(async () => ok({ unexpected: true }));
  const api = createOrderApi(request);
  expect(await api.updateShipping(id(1), { scheduledDispatchDate: "2026-02-30" })).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(await api.updateShipping(id(1), {})).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(request).not.toHaveBeenCalled();
  expect(await api.updateShipping(id(1), { scheduledDispatchDate: null })).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
  expect(request).toHaveBeenCalledWith(`/api/orders/${id(1)}/shipping`, expect.objectContaining({ method: "PATCH", body: JSON.stringify({ scheduledDispatchDate: null }) }));
});

test("order API reads the effective dispatch sender and rejects malformed or failed replies", async () => {
  const paths: string[] = [];
  const reply = { configured: { name: null, phone: "977000111" }, effective: { name: "Mi tienda", phone: "977000111" } };
  const api = createOrderApi(async (path) => { paths.push(path); return ok(reply); });
  expect(await api.getDispatchSender()).toEqual(ok({ name: "Mi tienda", phone: "977000111" }));
  expect(paths).toEqual(["/api/company/dispatch-sender"]);
  expect(await createOrderApi(async () => ok({ effective: { name: "" } })).getDispatchSender()).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
  const down: TransportError = { code: "NETWORK_ERROR", message: "offline" };
  expect(await createOrderApi(async () => err(down)).getDispatchSender()).toMatchObject({ success: false, error: { code: "NETWORK_ERROR" } });
});

test("rejectPayment posts the reason and parses the order aggregate", async () => {
  const calls: [string, RequestInit | undefined][] = [];
  const order = { unexpected: true };
  const api = createOrderApi(async (path, init) => { calls.push([path, init]); return ok(order); });
  expect(await api.rejectPayment(id(1), id(2), "El monto no coincide")).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
  expect(calls[0][0]).toBe(`/api/orders/${id(1)}/payments/${id(2)}/reject`);
  expect(calls[0][1]?.method).toBe("POST");
  expect(JSON.parse(String(calls[0][1]?.body))).toEqual({ reason: "El monto no coincide" });
  await api.rejectPayment(id(1), id(2), null);
  expect(JSON.parse(String(calls[1][1]?.body))).toEqual({ reason: null });
  expect(await api.rejectPayment("bad", id(2), null)).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(calls).toHaveLength(2);
  const conflict = createOrderApi(async () => err({ code: "API_ERROR", message: "Conflict",
    http: { status: 409, body: { code: "PAYMENT_CONFLICT", error: "Reviewed" } } }));
  expect(await conflict.rejectPayment(id(1), id(2), null)).toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
});

test("an order response keeps variantAttributes in option order after parsing", async () => {
  const total = { amount: 10, currency: "PEN" as const };
  const zero = { amount: 0, currency: "PEN" as const };
  const order = { revisions: { items: "A".repeat(43) }, taxSubmissionLock: null, number: 1001, id: id(1), companyId: id(2), buyerContact: null, buyer: null, source: "manual", checkoutEnabledAt: null, checkoutConfirmedAt: null, scheduledDispatchDate: null, shippedAt: null,
    sellerId: "seller", createdAt: "2026-09-29T12:00:00.000Z", deliveredAt: null, deliveredBy: null, shippedByVoucher: null, completedAt: null, cancelledAt: null, stockDeductedAt: null, status: "active", paymentStatus: "pending", deliveryStatus: "pending",
    stockDeducted: false, stockDue: null, total, paidAmount: zero, balanceDue: total, overpaidAmount: zero, cancelled: false, delivery: null, payments: [], itemsTotal: total, deliveryCost: zero, deliveryCharge: zero, extraFeeCharge: zero,
    items: [{ id: id(3), variantId: id(4), productName: "Polo", variantAttributes: { Talla: "L", Color: "Azul", Manga: "Larga" }, sku: null, quantity: 1, unitPrice: total, subtotal: total, mentionedPrice: null }] };
  const result = await createOrderApi(async () => ok(order)).getAggregate(id(1));
  expect(result.success && Object.entries(result.data.items[0].variantAttributes)).toEqual([["Talla", "L"], ["Color", "Azul"], ["Manga", "Larga"]]);
});

test("order API sends the items edit with its base revision and keeps the refusal codes of core", async () => {
  const revision = "R".repeat(43);
  const edit = { base: revision, lines: [{ variantId: id(2), quantity: 2 }] };
  const calls: [string, RequestInit | undefined][] = [];
  const refused = (status: number, body: unknown) => createOrderApi(async (path, init) => { calls.push([path, init]); return err({ code: "API_ERROR", message: "API error", http: { status, body } }); });
  expect(await refused(409, { code: "ORDER_CHANGED", error: "changed" }).editOrderItems(id(1), edit)).toMatchObject({ success: false, error: { code: "ORDER_CHANGED" } });
  expect(calls[0][0]).toBe(`/api/orders/${id(1)}/items`);
  expect(calls[0][1]?.method).toBe("PATCH");
  expect(JSON.parse(String(calls[0][1]?.body))).toEqual({ version: 1, ...edit });
  expect(await refused(409, { code: "DELIVERY_LOCKED", error: "locked" }).editOrderItems(id(1), edit)).toMatchObject({ error: { code: "DELIVERY_LOCKED" } });
  expect(await refused(422, { code: "VARIANT_NOT_FOUND", error: "gone", variantId: id(2) }).editOrderItems(id(1), edit)).toMatchObject({ error: { code: "VARIANT_NOT_FOUND", variantId: id(2) } });
  // A code with the wrong status is not trusted.
  expect(await refused(200, { code: "ORDER_CHANGED", error: "changed" }).editOrderItems(id(1), edit)).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  expect(await refused(404, { code: "ORDER_NOT_FOUND", error: "missing" }).editOrderItems(id(1), edit)).toMatchObject({ error: { code: "ORDER_NOT_FOUND" } });
  const invalid = createOrderApi(async () => ok({ unexpected: true }));
  expect(await invalid.editOrderItems(id(1), edit)).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  expect(await invalid.editOrderItems(id(1), { base: "x", lines: [] })).toMatchObject({ error: { code: "INVALID_INPUT" } });
  expect(await invalid.editOrderItems("not-an-id", edit)).toMatchObject({ error: { code: "INVALID_INPUT" } });
});

describe("order review requests", () => {
  const confirmation = { id: id(10), origin: "link" as const, linkAction: { id: id(11), action: "copy" as const },
    loaded: emptyReview().loaded, corrections: [{ itemId: id(3), quantity: 0 }] };
  const failing = (status: number, body: unknown, calls: [string, RequestInit | undefined][] = []) =>
    createOrderApi(async (path, init) => { calls.push([path, init]); return err({ code: "API_ERROR", message: "API error", http: { status, body } }); });

  test("loads the review of an order, optionally every row, and validates the reply", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const api = createOrderApi(async (path, init) => { calls.push([path, init]); return ok(emptyReview()); });
    expect(await api.loadOrderReview(id(1))).toMatchObject({ success: true, data: { version: 1 } });
    expect(await api.loadOrderReview(id(1), { allRows: true })).toMatchObject({ success: true });
    expect(calls.map(([path]) => path)).toEqual([`/api/orders/${id(1)}/review`, `/api/orders/${id(1)}/review?rows=all`]);
    expect(await createOrderApi(async () => ok({ unexpected: true })).loadOrderReview(id(1))).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
    expect(await api.loadOrderReview("nope")).toMatchObject({ error: { code: "INVALID_INPUT" } });
    expect(await failing(404, { code: "ORDER_NOT_FOUND", error: "missing" }).loadOrderReview(id(1))).toMatchObject({ error: { code: "ORDER_NOT_FOUND" } });
  });

  test("reads a price noted on a doubtful change", async () => {
    const reason = { kind: "price_noted" as const, amount: 70, units: 1 };
    const change = { ...reviewChange(1), decision: { kind: "doubtful" as const, reason } };
    const result = await createOrderApi(async () => ok(emptyReview({ doubtful: [{ change, quote: null }] }))).loadOrderReview(id(1));
    expect(result.success && result.data.doubtful[0].change.decision).toEqual({ kind: "doubtful", reason });
  });

  test("confirms a review with the client id and keeps the refusal codes with their payloads", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const reply = { version: 1, review: { id: id(10), origin: "link", correctedItems: 1, confirmedAt: "2026-10-31T16:00:00.000Z" }, changedMeanwhile: [], total: { amount: 59, currency: "PEN" }, stockDue: null };
    expect(await failing(409, { code: "REVIEW_OUTDATED", error: "outdated", affectedItemIds: [id(3)], newPoints: 1 }, calls).confirmOrderReview(id(1), confirmation))
      .toMatchObject({ success: false, error: { code: "REVIEW_OUTDATED", affectedItemIds: [id(3)], newPoints: 1 } });
    expect(calls[0][0]).toBe(`/api/orders/${id(1)}/reviews`);
    expect(calls[0][1]?.method).toBe("POST");
    expect(JSON.parse(String(calls[0][1]?.body))).toEqual({ version: 1, ...confirmation });
    for (const [status, code] of [[409, "ORDER_CHANGED"], [409, "DELIVERY_LOCKED"], [409, "ORDER_CANCELLED"], [422, "LAST_ITEM"], [400, "INVALID_INPUT"]] as const)
      expect(await failing(status, { code, error: "x" }).confirmOrderReview(id(1), confirmation)).toMatchObject({ error: { code } });
    expect(await failing(422, { code: "VARIANT_NOT_FOUND", error: "gone", variantId: id(2) }).confirmOrderReview(id(1), confirmation)).toMatchObject({ error: { code: "VARIANT_NOT_FOUND", variantId: id(2) } });
    // A code with the wrong status is not trusted.
    expect(await failing(200, { code: "ORDER_CHANGED", error: "x" }).confirmOrderReview(id(1), confirmation)).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
    expect(await failing(503, { code: "SERVICE_UNAVAILABLE", error: "down" }).confirmOrderReview(id(1), confirmation)).toMatchObject({ error: { code: "SERVICE_UNAVAILABLE" } });
    expect(await createOrderApi(async () => ok(reply)).confirmOrderReview(id(1), confirmation)).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
    expect(await createOrderApi(async () => ok(reply)).confirmOrderReview(id(1), { ...confirmation, corrections: [{ itemId: id(3), quantity: -1 }] })).toMatchObject({ error: { code: "INVALID_INPUT" } });
  });

  test("undoes a message and keeps the refusal reason", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    expect(await failing(409, { code: "UNDO_REFUSED", error: "later", reason: "later_change" }, calls).undoMessage(id(1), id(5)))
      .toMatchObject({ success: false, error: { code: "UNDO_REFUSED", reason: "later_change" } });
    expect(calls[0][0]).toBe(`/api/orders/${id(1)}/messages/${id(5)}/undo`);
    expect(calls[0][1]?.method).toBe("POST");
    expect(await failing(409, { code: "UNDO_REFUSED", error: "x", reason: "not_sold", variantId: id(2) }).undoMessage(id(1), id(5))).toMatchObject({ error: { reason: "not_sold" } });
    expect(await failing(404, { code: "ORDER_NOT_FOUND", error: "x" }).undoMessage(id(1), id(5))).toMatchObject({ error: { code: "ORDER_NOT_FOUND" } });
    expect(await createOrderApi(async () => ok({ unexpected: true })).undoMessage(id(1), id(5))).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
    expect(await createOrderApi(async () => ok(null)).undoMessage("nope", id(5))).toMatchObject({ error: { code: "INVALID_INPUT" } });
  });

  test("records a link action by its client id and accepts the empty answer", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const api = createOrderApi(async (path, init) => { calls.push([path, init]); return ok(null); });
    expect(await api.recordLinkAction(id(1), { id: id(11), action: "share" })).toMatchObject({ success: true });
    expect(calls[0][0]).toBe(`/api/orders/${id(1)}/link-actions`);
    expect(JSON.parse(String(calls[0][1]?.body))).toEqual({ version: 1, id: id(11), action: "share" });
    expect(await failing(404, { code: "ORDER_NOT_FOUND", error: "x" }).recordLinkAction(id(1), { id: id(11), action: "copy" })).toMatchObject({ error: { code: "ORDER_NOT_FOUND" } });
    expect(await api.recordLinkAction("nope", { id: id(11), action: "copy" })).toMatchObject({ error: { code: "INVALID_INPUT" } });
  });
});

test("parses PAYMENT_EXCEEDS_BALANCE with its balance", async () => {
  const body = { code: "PAYMENT_EXCEEDS_BALANCE", error: "Payment exceeds the pending balance", balanceDue: { amount: 60, currency: "PEN" } };
  const refused = createOrderApi(async () => err({ code: "API_ERROR", message: "API error", http: { status: 409, body } }));
  const total = { amount: 999, currency: "PEN" } as const;
  expect(await refused.registerPayment(id(1), { paymentId: id(5), amount: total, method: "digital_wallet", deductStockIfPartial: false }))
    .toMatchObject({ success: false, error: { code: "PAYMENT_EXCEEDS_BALANCE", balanceDue: { amount: 60, currency: "PEN" } } });
  expect(await refused.create({ id: id(1), items: [{ variantId: id(2), quantity: 1 }] }))
    .toMatchObject({ success: false, error: { code: "PAYMENT_EXCEEDS_BALANCE", balanceDue: { amount: 60, currency: "PEN" } } });
  const wrongStatus = createOrderApi(async () => err({ code: "API_ERROR", message: "API error", http: { status: 422, body } }));
  expect(await wrongStatus.registerPayment(id(1), { paymentId: id(5), amount: total, method: "digital_wallet", deductStockIfPartial: false }))
    .toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
});

test("findVariantPrices asks for the variants and turns the answer into pricing by variant", async () => {
  const paths: string[] = [];
  const api = createOrderApi(async path => { paths.push(path); return ok([{ variantId: id(1), salePrice: { amount: 10, currency: "PEN" },
    volumePrices: [{ minQuantity: 10, unitPrice: { amount: 8, currency: "PEN" } }] }]); });
  expect(await api.findVariantPrices([id(1), id(2)])).toEqual(ok(new Map([[id(1), { salePrice: { amount: 10, currency: "PEN" },
    volumePrices: [{ minQuantity: 10, unitPrice: { amount: 8, currency: "PEN" } }] }]])));
  expect(paths).toEqual([`/api/orders/variant-prices?variantIds=${encodeURIComponent(`${id(1)},${id(2)}`)}`]);
  expect(await api.findVariantPrices([])).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(await createOrderApi(async () => ok({ nope: 1 })).findVariantPrices([id(1)])).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
});

const candidate = { id: id(7), provider: "yape", amount: { amount: 25, currency: "PEN" }, senderName: "Lucía Quispe", code: "482", occurredAt: "2026-12-07T15:42:00.000Z" };

test("reads the wallet candidates of a report and validates the reply", async () => {
  const calls: string[] = [];
  const api = createOrderApi(async (path) => { calls.push(path); return ok({ candidates: [candidate] }); });
  expect(await api.listWalletCandidates(id(1), id(2))).toEqual(ok([candidate]));
  expect(calls).toEqual([`/api/orders/${id(1)}/payments/${id(2)}/wallet-candidates`]);
  expect(await api.listWalletCandidates("bad", id(2))).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  const invalid = createOrderApi(async () => ok({ candidates: [{ ...candidate, extra: true }] }));
  expect(await invalid.listWalletCandidates(id(1), id(2))).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
});

test("confirms a report with a read payment and keeps the unavailable refusal", async () => {
  const calls: [string, RequestInit | undefined][] = [];
  const api = createOrderApi(async (path, init) => { calls.push([path, init]); return ok({ unexpected: true }); });
  expect(await api.confirmWithWalletPayment(id(1), id(2), id(7))).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
  expect(calls[0][0]).toBe(`/api/orders/${id(1)}/payments/${id(2)}/wallet-match`);
  expect(JSON.parse(String(calls[0][1]?.body))).toEqual({ walletPaymentId: id(7) });
  expect(await api.confirmWithWalletPayment(id(1), id(2), "bad")).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  const refused = (status: number, body: unknown) => createOrderApi(async () => err({ code: "API_ERROR", message: "Refused", http: { status, body } }));
  expect(await refused(409, { code: "WALLET_PAYMENT_UNAVAILABLE", error: "Used" }).confirmWithWalletPayment(id(1), id(2), id(7)))
    .toMatchObject({ success: false, error: { code: "WALLET_PAYMENT_UNAVAILABLE" } });
  expect(await refused(500, { code: "WALLET_PAYMENT_UNAVAILABLE", error: "Used" }).confirmWithWalletPayment(id(1), id(2), id(7)))
    .toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
  expect(await refused(409, { code: "PAYMENT_CONFLICT", error: "Decided" }).confirmWithWalletPayment(id(1), id(2), id(7)))
    .toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
});

test("maps the notice of a reported payment from the order response", async () => {
  const total = { amount: 25, currency: "PEN" as const };
  const zero = { amount: 0, currency: "PEN" as const };
  const notice = { provider: "yape", amount: { amount: 20, currency: "PEN" }, code: null, occurredAt: "2026-12-07T15:42:00.000Z" };
  const order = { number: 1001, id: id(1), buyerContact: null, buyer: null, source: "manual", checkoutEnabledAt: null, checkoutConfirmedAt: null, scheduledDispatchDate: null, shippedAt: null, sellerId: "seller",
    createdAt: "2026-12-07T15:30:00.000Z", deliveredAt: null, deliveredBy: null, shippedByVoucher: null, completedAt: null, status: "active", paymentStatus: "pending", deliveryStatus: "pending", stockDeducted: false,
    revisions: { items: "A".repeat(43) }, taxSubmissionLock: null, cancelledAt: null, stockDeductedAt: null, stockDue: null, companyId: id(2), paidAmount: zero, balanceDue: total, overpaidAmount: zero,
    cancelled: false, delivery: null, itemsTotal: total, deliveryCost: zero, deliveryCharge: zero, extraFeeCharge: zero, total,
    payments: [{ id: id(9), orderId: id(1), status: "reported", currency: "PEN", amount: null, method: null, data: { receiptImageId: id(8), reportedAt: "2026-12-07T15:43:00.000Z", amountMismatch: notice } }],
    items: [{ id: id(3), variantId: id(4), productName: "Item", variantAttributes: {}, sku: null, quantity: 1, unitPrice: total, subtotal: total, mentionedPrice: null }] };
  const read = await createOrderApi(async () => ok(order)).getAggregate(id(1));
  expect(read).toMatchObject({ success: true, data: { payments: [{ data: { amountMismatch: notice } }] } });
  const without = { ...order, payments: [{ ...order.payments[0], data: { ...order.payments[0].data, amountMismatch: null } }] };
  expect(await createOrderApi(async () => ok(without)).getAggregate(id(1))).toMatchObject({ success: true, data: { payments: [{ data: { amountMismatch: null } }] } });
});

test("reads the current customer of an order and refuses a response it does not know", async () => {
  const paths: string[] = [];
  const orderId = "00000000-0000-4000-8000-000000000003";
  const api = createOrderApi(async path => { paths.push(path); return ok({ customer: { id: orderId, name: "Carla Ríos", phone: null, document: null } }); });
  expect(await api.getOrderCustomer(orderId)).toMatchObject({ success: true, data: { customer: { name: "Carla Ríos", phone: null } } });
  expect(paths).toEqual([`/api/orders/${orderId}/customer`]);
  expect(await api.getOrderCustomer("nope")).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(await createOrderApi(async () => ok({ customer: "x" })).getOrderCustomer(orderId)).toMatchObject({ success: false });
});

test("reads the method name of each payment, and none for a payment without a method", async () => {
  const orderId = "00000000-0000-4000-8000-000000000003";
  const withMethod = "00000000-0000-4000-8000-000000000010";
  const without = "00000000-0000-4000-8000-000000000011";
  const paths: string[] = [];
  const api = createOrderApi(async path => { paths.push(path); return ok({ payments: [
    { paymentId: withMethod, kind: "cash", paymentMethod: { id: orderId, name: "Efectivo" } },
    { paymentId: without, kind: "digital_wallet", paymentMethod: null }] }); });
  const names = await api.getPaymentMethods(orderId);
  expect(names.success && [...names.data]).toEqual([[withMethod, { kind: "cash", name: "Efectivo" }], [without, { kind: "digital_wallet", name: null }]]);
  expect(paths).toEqual([`/api/orders/${orderId}/payment-methods`]);
  expect(await api.getPaymentMethods("nope")).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(await createOrderApi(async () => ok({ payments: "x" })).getPaymentMethods(orderId)).toMatchObject({ success: false });
});

test("cancelling without permission is not read as a lost session", async () => {
  for (const code of ["PERMISSION_DENIED", "ACCESS_DEACTIVATED"] as const) {
    const api = createOrderApi(async () => err({ code, message: "Refused", http: { status: 403, body: { code, error: "Refused" } } }));
    expect(await api.cancel(id(1))).toEqual(err({ code, message: "Refused" }));
  }
});

test("reads the link message and keeps the HTTP answer of a taken link", async () => {
  const orderId = "11111111-1111-4111-8111-111111111111";
  const message = { kind: "cancelled", number: 1042 };
  const request = jest.fn(async (_path: string, _init?: RequestInit) => ({ success: true as const, data: { version: 1, message } as unknown }));
  expect(await createOrderApi(request).loadLinkMessage(orderId)).toEqual({ success: true, data: message });
  expect(request).toHaveBeenLastCalledWith(`/api/orders/${orderId}/link-message`, { headers: { "x-order-discounts": "1", "x-delivery-dispatch": "1", "x-order-in-store": "1", "x-order-chat-additions": "1", "x-order-fulfillment-authors": "1" } });
  const action = { id: "22222222-2222-4222-8222-222222222222", action: "send" as const };
  expect(await createOrderApi(request).recordTakenLink(orderId, action)).toEqual({ success: true, data: undefined });
  expect(request.mock.lastCall?.[0]).toBe(`/api/orders/${orderId}/link-actions`);
  const refused = { success: false as const, error: { code: "API_ERROR" as const, message: "x", http: { status: 404, body: {} } } };
  expect(await createOrderApi(async () => refused).recordTakenLink(orderId, action)).toEqual(refused);
  expect(await createOrderApi(request).recordTakenLink("no-uuid", action)).toMatchObject({ error: { http: { status: 400 } } });
});
