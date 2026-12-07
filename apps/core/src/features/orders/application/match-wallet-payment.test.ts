import { expect, test } from "vitest";
import { err } from "@shared/functional";
import { matchWalletPayment } from "@core/src/features/orders/application/match-wallet-payment";
import { companyId, createWorld, orderIdOf, paymentIdOf, walletId } from "@core/src/features/orders/application/wallet-match-fixtures";

const reportSeed = (n: number) => ({ kind: "report", orderId: orderIdOf(n), paymentId: paymentIdOf(n) }) as const;
const walletSeed = (n: number) => ({ kind: "wallet_payment", walletPaymentId: walletId(n) }) as const;
const access = { companyId };

test("confirms the report automatically on a unique match and publishes payment_confirmed", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  expect(await matchWalletPayment(reportSeed(1), access, world.matchDeps)).toMatchObject({ success: true,
    data: { kind: "confirmed", orderId: orderIdOf(1), paymentId: paymentIdOf(1), walletPaymentId: walletId(1), stockStatus: "deducted" } });
  expect(world.payment(1)).toMatchObject({ status: "confirmed", method: "digital_wallet", walletProvider: "yape", amount: { amount: 25 },
    data: { confirmedBy: { kind: "system" }, walletPayment: { id: walletId(1), code: "482" }, evidence: { kind: "buyer_report" } } });
  expect(world.wallet(1)?.consumed).toBe(true);
  expect(world.published).toEqual([{ companyId, orderId: orderIdOf(1), paymentId: paymentIdOf(1) }]);
});

test("confirms the same pair when the read payment is the seed", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  expect(await matchWalletPayment(walletSeed(1), access, world.matchDeps)).toMatchObject({ success: true, data: { kind: "confirmed", orderId: orderIdOf(1) } });
});

test("leaves the report pending when no read payment matches", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1, 30);
  expect(await matchWalletPayment(reportSeed(1), access, world.matchDeps)).toMatchObject({ success: true, data: { kind: "no_candidate" } });
  expect(world.payment(1).status).toBe("reported");
  expect(world.wallet(1)?.consumed).toBe(false);
});

test("leaves both reports pending when one read payment matches two reports", async () => {
  const world = createWorld();
  world.addOrder(3); world.addOrder(4); world.addReport(3); world.addReport(4); world.addWallet(1);
  expect(await matchWalletPayment(reportSeed(3), access, world.matchDeps)).toMatchObject({ success: true, data: { kind: "ambiguous" } });
  expect(await matchWalletPayment(walletSeed(1), access, world.matchDeps)).toMatchObject({ success: true, data: { kind: "ambiguous" } });
  expect([world.payment(3).status, world.payment(4).status]).toEqual(["reported", "reported"]);
  expect(world.wallet(1)?.consumed).toBe(false);
});

test("leaves the report pending when it has two candidates", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1); world.addWallet(2);
  expect(await matchWalletPayment(reportSeed(1), access, world.matchDeps)).toMatchObject({ success: true, data: { kind: "ambiguous", candidateCount: 2 } });
  expect(world.payment(1).status).toBe("reported");
});

test("does nothing when the report was decided before matching", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  await matchWalletPayment(reportSeed(1), access, world.matchDeps);
  world.addWallet(2);
  expect(await matchWalletPayment(reportSeed(1), access, world.matchDeps)).toMatchObject({ success: true, data: { kind: "not_eligible" } });
  expect(world.wallet(2)?.consumed).toBe(false);
});

test("does nothing for an order with a confirmed partial payment", async () => {
  const world = createWorld();
  world.addOrder(7); world.addReport(7); world.addWallet(1);
  const order = world.order(7);
  world.setOrder({ ...order, payments: [...order.payments, { id: "00000000-0000-4000-8000-000000000999" as never, orderId: order.id, status: "confirmed",
    amount: { amount: 10, currency: "PEN" }, method: "digital_wallet", deductStockIfPartial: false, data: { confirmedAt: new Date(), confirmedBy: { kind: "legacy" }, evidence: { kind: "manual" } } }] });
  expect(await matchWalletPayment(reportSeed(7), access, world.matchDeps)).toMatchObject({ success: true, data: { kind: "not_eligible" } });
  expect(world.wallet(1)?.consumed).toBe(false);
});

test("does nothing for a cancelled order", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  world.setOrder({ ...world.order(1), cancelled: true, cancelledAt: new Date() });
  expect(await matchWalletPayment(reportSeed(1), access, world.matchDeps)).toMatchObject({ success: true, data: { kind: "not_eligible" } });
  expect(world.wallet(1)?.consumed).toBe(false);
});

test("reports raced when the read payment was used meanwhile", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  const confirm = world.matchDeps.confirm;
  const used = await world.confirmDeps.consumeWalletPayment(walletId(1), new Date(0), new Date());
  expect(used.success).toBe(true);
  expect(await matchWalletPayment(reportSeed(1), access, { ...world.matchDeps, findAvailableWalletPayments: async () => ({ success: true, data: [
    { id: walletId(1), provider: "yape", amount: { amount: 25, currency: "PEN" }, occurredAt: new Date("2026-12-07T10:42:00Z") }] }), confirm }))
    .toMatchObject({ success: true, data: { kind: "raced" } });
  expect(world.payment(1).status).toBe("reported");
  expect(world.published).toEqual([]);
});

test("reports raced when the report was approved by hand after the unlocked read", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  const stale = await world.matchDeps.findReportForMatch(orderIdOf(1), paymentIdOf(1));
  const order = world.order(1);
  world.setOrder({ ...order, payments: [{ id: paymentIdOf(1), orderId: order.id, status: "confirmed", amount: { amount: 25, currency: "PEN" }, method: "bank_transfer",
    deductStockIfPartial: false, data: { confirmedAt: new Date(), confirmedBy: { kind: "seller", userId: "s" as never }, evidence: { kind: "manual" } } }] });
  expect(await matchWalletPayment(reportSeed(1), access, { ...world.matchDeps, findReportForMatch: async () => stale })).toMatchObject({ success: true, data: { kind: "raced" } });
  expect(world.wallet(1)?.consumed).toBe(false);
});

test("rolls back without consuming the read payment when the confirmation is refused", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  const refused = { ...world.matchDeps, confirm: async (input: Parameters<typeof world.confirmStep>[0]) => {
    await world.confirmDeps.consumeWalletPayment(input.walletPaymentId, new Date(0), new Date());
    return err({ code: "PAYMENT_EXCEEDS_BALANCE" as const, message: "Payment exceeds the pending balance", balanceDue: { amount: 10, currency: "PEN" as const } });
  } };
  expect(await matchWalletPayment(reportSeed(1), access, refused)).toMatchObject({ success: false, error: { code: "PAYMENT_EXCEEDS_BALANCE" } });
  expect(world.wallet(1)?.consumed).toBe(false);
  expect(world.payment(1).status).toBe("reported");
});

test("returns a retryable failure when persistence is unavailable", async () => {
  const world = createWorld({ failPersistence: true });
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  expect(await matchWalletPayment(reportSeed(1), access, world.matchDeps)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});

test("a read payment arriving after the earlier candidates were used confirms the report", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  await world.confirmDeps.consumeWalletPayment(walletId(1), new Date(0), new Date());
  world.addWallet(2);
  expect(await matchWalletPayment(walletSeed(2), access, world.matchDeps)).toMatchObject({ success: true, data: { kind: "confirmed", walletPaymentId: walletId(2) } });
});

test("a read payment arriving while an earlier candidate is still available confirms nothing", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1); world.addWallet(2);
  expect(await matchWalletPayment(walletSeed(2), access, world.matchDeps)).toMatchObject({ success: true, data: { kind: "ambiguous" } });
  expect(world.payment(1).status).toBe("reported");
});

test("a matching run that fails leaves the report pending, and a hand approval wins over a later run", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  const down = createWorld({ failPersistence: true });
  expect(await matchWalletPayment(reportSeed(1), access, { ...world.matchDeps, transaction: down.transaction })).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  // The report is still pending and its read payment untouched: the seller can review it by hand.
  expect(world.payment(1).status).toBe("reported");
  expect(world.wallet(1)?.consumed).toBe(false);
  expect(world.published).toEqual([]);
  const order = world.order(1);
  world.setOrder({ ...order, payments: [{ id: paymentIdOf(1), orderId: order.id, status: "confirmed", amount: { amount: 25, currency: "PEN" }, method: "bank_transfer",
    deductStockIfPartial: false, data: { confirmedAt: new Date(), confirmedBy: { kind: "seller", userId: "s" as never }, evidence: { kind: "manual" } } }] });
  // The matching that arrives late (a retry) does not undo or duplicate the seller's decision.
  expect(await matchWalletPayment(reportSeed(1), access, world.matchDeps)).toMatchObject({ success: true, data: { kind: "not_eligible" } });
  expect(world.payment(1)).toMatchObject({ status: "confirmed", data: { confirmedBy: { kind: "seller" } } });
  expect(world.wallet(1)?.consumed).toBe(false);
  expect(world.published).toEqual([]);
});
