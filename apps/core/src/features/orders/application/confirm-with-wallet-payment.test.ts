import { expect, test } from "vitest";
import type { UserId } from "@core/src/features/orders/domain/order";
import { confirmWithWalletPayment } from "@core/src/features/orders/application/confirm-with-wallet-payment";
import { matchWalletPayment } from "@core/src/features/orders/application/match-wallet-payment";
import { companyId, createWorld, orderIdOf, paymentIdOf, rules, walletId } from "@core/src/features/orders/application/wallet-match-fixtures";

const seller = { companyId, userId: "seller-1" as UserId };
const pick = (order: number, wallet: number) => ({ orderId: orderIdOf(order), paymentId: paymentIdOf(order), walletPaymentId: walletId(wallet) });
const depsOf = (world: ReturnType<typeof createWorld>) => ({ transaction: world.transaction, confirm: world.confirmStep });

test("confirms the report with the read payment amount, provider and code, with the seller as actor", async () => {
  const world = createWorld();
  world.addOrder(3); world.addOrder(4); world.addReport(3); world.addReport(4); world.addWallet(1);
  expect(await confirmWithWalletPayment(pick(3, 1), seller, depsOf(world))).toMatchObject({ success: true, data: { order: { id: orderIdOf(3) } } });
  expect(world.payment(3)).toMatchObject({ status: "confirmed", method: "digital_wallet", walletProvider: "yape", amount: { amount: 25 },
    data: { confirmedBy: { kind: "seller", userId: "seller-1" }, walletPayment: { id: walletId(1), code: "482" } } });
  expect(world.wallet(1)?.consumed).toBe(true);
  expect(world.published).toHaveLength(1);
  expect(await matchWalletPayment({ kind: "report", orderId: orderIdOf(4), paymentId: paymentIdOf(4) }, { companyId }, rules, world.matchDeps))
    .toMatchObject({ success: true, data: { outcomes: [{ kind: "no_name_match" }] } });
});

test("answers wallet payment unavailable when the read payment was used by another order", async () => {
  const world = createWorld();
  world.addOrder(3); world.addOrder(4); world.addReport(3); world.addReport(4); world.addWallet(1);
  await confirmWithWalletPayment(pick(3, 1), seller, depsOf(world));
  expect(await confirmWithWalletPayment(pick(4, 1), seller, depsOf(world))).toMatchObject({ success: false, error: { code: "WALLET_PAYMENT_UNAVAILABLE" } });
  expect(world.payment(4).status).toBe("reported");
});

test("answers wallet payment unavailable when the read payment is older than one hour", async () => {
  const world = createWorld();
  world.addOrder(1, 25, new Date("2026-12-07T08:00:00Z")); world.addReport(1); world.addWallet(1, 25, new Date("2026-12-07T09:20:00Z"));
  expect(await confirmWithWalletPayment(pick(1, 1), seller, depsOf(world))).toMatchObject({ success: false, error: { code: "WALLET_PAYMENT_UNAVAILABLE" } });
});

test("answers payment conflict when the report was already confirmed automatically", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  await matchWalletPayment({ kind: "report", orderId: orderIdOf(1), paymentId: paymentIdOf(1) }, { companyId }, rules, world.matchDeps);
  expect(world.payment(1)).toMatchObject({ status: "confirmed", data: { confirmedBy: { kind: "system" } } });
  world.addWallet(2);
  expect(await confirmWithWalletPayment(pick(1, 2), seller, depsOf(world))).toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
  expect(world.wallet(2)?.consumed).toBe(false);
});

test("answers the stored order when the same pick is repeated", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  await confirmWithWalletPayment(pick(1, 1), seller, depsOf(world));
  expect(await confirmWithWalletPayment(pick(1, 1), seller, depsOf(world))).toMatchObject({ success: true, data: { order: { id: orderIdOf(1) } } });
  expect(world.published).toHaveLength(1);
});

test("answers payment exceeds balance when the read payment is above the pending balance", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  const order = world.order(1);
  world.setOrder({ ...order, payments: [...order.payments, { id: "00000000-0000-4000-8000-000000000999" as never, orderId: order.id, status: "confirmed",
    amount: { amount: 10, currency: "PEN" }, method: "digital_wallet", deductStockIfPartial: false, data: { confirmedAt: new Date(), confirmedBy: { kind: "legacy" }, evidence: { kind: "manual" } } }] });
  expect(await confirmWithWalletPayment(pick(1, 1), seller, depsOf(world))).toMatchObject({ success: false, error: { code: "PAYMENT_EXCEEDS_BALANCE", balanceDue: { amount: 15 } } });
  expect(world.wallet(1)?.consumed).toBe(false);
});

test("answers wallet payment unavailable when the read payment is not a candidate of the report and consumes nothing", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1);
  world.addOrder(2, 25, new Date("2026-12-07T10:40:00Z")); world.addReport(2);
  world.addWallet(1, 30);
  world.addWallet(2, 25, new Date("2026-12-07T10:35:00Z"));
  for (const wallet of [1, 2]) {
    const target = wallet === 1 ? 1 : 2;
    expect(await confirmWithWalletPayment(pick(target, wallet), seller, depsOf(world))).toMatchObject({ success: false, error: { code: "WALLET_PAYMENT_UNAVAILABLE" } });
    expect(world.wallet(wallet)?.consumed).toBe(false);
    expect(world.payment(target).status).toBe("reported");
  }
  expect(world.published).toEqual([]);
});

test("answers order cancelled for a cancelled order", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  world.setOrder({ ...world.order(1), cancelled: true, cancelledAt: new Date() });
  expect(await confirmWithWalletPayment(pick(1, 1), seller, depsOf(world))).toMatchObject({ success: false, error: { code: "ORDER_CANCELLED" } });
  expect(world.wallet(1)?.consumed).toBe(false);
});

test("attaches the single wallet of the provider when the seller picks Es este pago", async () => {
  const world = createWorld();
  world.addOrder(3); world.addReport(3); world.addWallet(1);
  world.addWalletMethod({ id: "00000000-0000-4000-8000-0000000009a1" as never, name: "Yape Rosa", kind: "digital_wallet", provider: "Yape", holder: "Rosa Díaz", walletProvider: "yape" });
  expect(await confirmWithWalletPayment(pick(3, 1), seller, depsOf(world))).toMatchObject({ success: true });
  expect(world.payment(3)).toMatchObject({ status: "confirmed", paymentMethod: { name: "Yape Rosa", kind: "digital_wallet" } });
});
