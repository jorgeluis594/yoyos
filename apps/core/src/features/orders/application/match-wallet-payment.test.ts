import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { matchWalletPayment, type MatchSeed } from "@core/src/features/orders/application/match-wallet-payment";
import { companyId, createWorld, now, orderIdOf, paymentIdOf, rules, walletId } from "@core/src/features/orders/application/wallet-match-fixtures";

type World = ReturnType<typeof createWorld>;
const reportSeed = (n: number): MatchSeed => ({ kind: "report", orderId: orderIdOf(n), paymentId: paymentIdOf(n) });
const walletSeed = (n: number): MatchSeed => ({ kind: "wallet_payment", walletPaymentId: walletId(n) });
const access = { companyId };
const run = (world: World, seed: MatchSeed, deps = world.matchDeps) => matchWalletPayment(seed, access, rules, deps);
const kinds = async (world: World, seed: MatchSeed, deps = world.matchDeps) => {
  const result = await run(world, seed, deps);
  if (!result.success) throw new Error(result.error.code);
  return result.data.outcomes.map((outcome) => outcome.kind);
};
const confirmedBy = (world: World, n: number) => world.payment(n).status === "confirmed";
const minutes = (value: number) => new Date(now.getTime() + value * 60_000);

test("confirms a report whose buyer name matches the sender of the only payment of the order total", async () => {
  const world = createWorld();
  world.addOrder(1, 25, undefined, "Lucia Quispe"); world.addReport(1); world.addWallet(1, 25, undefined, null);
  expect(await run(world, reportSeed(1))).toMatchObject({ success: true, data: { outcomes: [{ kind: "confirmed", orderId: orderIdOf(1), paymentId: paymentIdOf(1), walletPaymentId: walletId(1), stockStatus: "deducted" }] } });
  expect(world.payment(1)).toMatchObject({ status: "confirmed", method: "digital_wallet", walletProvider: "yape", amount: { amount: 25 },
    data: { confirmedBy: { kind: "system" }, walletPayment: { id: walletId(1), code: null }, evidence: { kind: "buyer_report" } } });
  expect(world.wallet(1)?.consumed).toBe(true);
  expect(world.published).toEqual([{ companyId, orderId: orderIdOf(1), paymentId: paymentIdOf(1) }]);
});

test("confirms when the payment arrives after the report", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  expect(await kinds(world, walletSeed(1))).toEqual(["confirmed"]);
  expect(confirmedBy(world, 1)).toBe(true);
});

test("confirms each of two reports with the payment of its own sender", async () => {
  const world = createWorld();
  world.addOrder(1, 25, undefined, "Ana Rojas"); world.addOrder(2, 25, undefined, "Lucía Quispe"); world.addReport(1); world.addReport(2);
  world.addWallet(1, 25, undefined, "111", "Lucía Quispe Mamani"); world.addWallet(2, 25, undefined, "222", "Ana Rojas Paz");
  expect(await kinds(world, reportSeed(1))).toEqual(["confirmed"]);
  expect(await kinds(world, reportSeed(2))).toEqual(["confirmed"]);
  expect(world.payment(1)).toMatchObject({ data: { walletPayment: { id: walletId(2) } } });
  expect(world.payment(2)).toMatchObject({ data: { walletPayment: { id: walletId(1) } } });
});

test("confirms neither of two reports of the same buyer and total", async () => {
  const world = createWorld();
  world.addOrder(1); world.addOrder(2); world.addReport(1); world.addReport(2); world.addWallet(1);
  expect(await kinds(world, reportSeed(1))).toEqual(["competing"]);
  expect(await kinds(world, reportSeed(2))).toEqual(["competing"]);
  expect(await kinds(world, walletSeed(1))).toEqual(["competing", "competing"]);
  expect([world.payment(1).status, world.payment(2).status]).toEqual(["reported", "reported"]);
  expect(world.wallet(1)?.consumed).toBe(false);
});

test("stores the notice and leaves the read payment unused when the amount differs", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1, 20);
  expect(await run(world, reportSeed(1))).toMatchObject({ success: true, data: { outcomes: [{ kind: "amount_mismatch", walletPaymentId: walletId(1) }] } });
  expect(world.payment(1)).toMatchObject({ status: "reported", data: { amountMismatch: { provider: "yape", amount: { amount: 20, currency: "PEN" }, code: "482", occurredAt: new Date("2026-12-07T10:42:00Z") } } });
  expect(world.wallet(1)?.consumed).toBe(false);
  expect(world.published).toEqual([]);
});

test("never confirms a report with the notice when a payment of its total arrives", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1, 20);
  await run(world, reportSeed(1));
  world.addWallet(2, 25, minutes(0));
  expect(await kinds(world, reportSeed(1))).toEqual(["noticed"]);
  expect(await kinds(world, walletSeed(2))).toEqual(["no_name_match"]);
  expect(world.payment(1).status).toBe("reported");
  expect(world.wallet(2)?.consumed).toBe(false);
});

test("a payment seed confirms the exact-amount report and gives the other report no notice", async () => {
  const world = createWorld();
  world.addOrder(1, 25); world.addOrder(2, 20); world.addReport(1); world.addReport(2); world.addWallet(1, 20);
  expect(await kinds(world, walletSeed(1))).toEqual(["confirmed"]);
  expect(confirmedBy(world, 2)).toBe(true);
  expect(world.payment(1)).toMatchObject({ status: "reported", data: { receiptImageId: expect.any(String) } });
  expect(world.payment(1).data).not.toHaveProperty("amountMismatch");
});

test("a report evaluated after the payment confirmed another report of its buyer gets nothing", async () => {
  const world = createWorld();
  world.addOrder(1, 25); world.addOrder(2, 20); world.addReport(1); world.addReport(2); world.addWallet(1, 20);
  await run(world, walletSeed(1));
  expect(await kinds(world, reportSeed(1))).toEqual(["no_name_match"]);
  expect(world.payment(1).data).not.toHaveProperty("amountMismatch");
});

test("a payment matching two reports of other totals gives neither a notice", async () => {
  const world = createWorld();
  world.addOrder(1, 25); world.addOrder(2, 30); world.addReport(1); world.addReport(2); world.addWallet(1, 20);
  expect(await kinds(world, walletSeed(1))).toEqual(["notice_competing", "notice_competing"]);
  for (const n of [1, 2]) expect(world.payment(n).data).not.toHaveProperty("amountMismatch");
});

test("a payment seed stops after the confirmation that used the seed payment", async () => {
  const world = createWorld();
  world.addOrder(1, 25); world.addOrder(2, 30); world.addReport(1); world.addReport(2); world.addWallet(1, 25);
  expect(await kinds(world, walletSeed(1))).toEqual(["confirmed"]);
});

/** Seed payment of S/ 20 for reports A (S/ 25, which has its own exact payment) and B (S/ 30). */
function seedWithOwnPayment(options: Parameters<typeof createWorld>[0] = {}) {
  const world = createWorld(options);
  world.addOrder(1, 25); world.addOrder(2, 30); world.addReport(1); world.addReport(2); world.addWallet(1, 20); world.addWallet(2, 25);
  return world;
}

test("a payment seed continues when a report was confirmed with its own other payment", async () => {
  const world = seedWithOwnPayment();
  expect(await kinds(world, walletSeed(1))).toEqual(["confirmed", "amount_mismatch"]);
  expect(world.payment(1)).toMatchObject({ status: "confirmed", data: { walletPayment: { id: walletId(2) } } });
  expect(world.payment(2)).toMatchObject({ status: "reported", data: { amountMismatch: { amount: { amount: 20 } } } });
  expect(world.wallet(1)?.consumed).toBe(false);
});

function reportsOfOtherTotals(options: Parameters<typeof createWorld>[0]) {
  const world = createWorld(options);
  world.addOrder(1, 25); world.addOrder(2, 30); world.addReport(1); world.addReport(2); world.addWallet(1, 20);
  return world;
}

test("a payment seed stops at the report and time bounds and reports it as truncated", async () => {
  const byCount = reportsOfOtherTotals({ limits: { seedReports: 1, seedBudgetMs: 20_000 } });
  expect(await run(byCount, walletSeed(1))).toMatchObject({ success: true, data: { truncated: true, truncation: { reason: "max_reports", evaluatedCount: 1, remainingCount: 1 }, outcomes: [{}] } });
  let calls = 0;
  const byTime = reportsOfOtherTotals({ limits: { seedReports: 20, seedBudgetMs: 20_000 }, clock: () => new Date(now.getTime() + 5_000 * calls++) });
  expect(await run(byTime, walletSeed(1))).toMatchObject({ success: true, data: { truncated: true, truncation: { reason: "budget", evaluatedCount: 1, remainingCount: 1 } } });
  expect(await run(reportsOfOtherTotals({}), walletSeed(1))).toMatchObject({ success: true, data: { truncated: false, truncation: null } });
});

test("a payment seed whose second report fails is retried and evaluates every report once", async () => {
  const world = seedWithOwnPayment();
  let evaluations = 0;
  const failing = { ...world.matchDeps, transaction: ((company, work) => { evaluations += 1; return evaluations === 3 ? Promise.resolve(err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" })) : world.transaction(company, work); }) as typeof world.transaction };
  expect(await run(world, walletSeed(1), failing)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect(confirmedBy(world, 1)).toBe(true);
  expect(await kinds(world, walletSeed(1))).toEqual(["amount_mismatch"]);
  expect(world.published).toHaveLength(1);
  expect(world.payment(2)).toMatchObject({ status: "reported", data: { amountMismatch: { amount: { amount: 20 } } } });
});

test("returns the largest pending-reports count of the job so the handler warns once", async () => {
  const world = createWorld();
  world.addOrder(1, 25, undefined, "Lucía Quispe"); world.addOrder(2, 25, undefined, "Pedro Gómez"); world.addOrder(3, 40, undefined, "Rosa Díaz");
  for (const n of [1, 2, 3]) world.addReport(n);
  world.addWallet(1);
  expect(await run(world, reportSeed(1))).toMatchObject({ success: true, data: { maxReportCount: 3, outcomes: [{ kind: "confirmed", reportCount: 3, competitorCount: 0 }] } });
});

test("ends without locking the order when no read payment can pair", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1, 25, new Date("2026-12-07T10:20:00Z"));
  expect(await run(world, reportSeed(1))).toMatchObject({ success: true, data: { outcomes: [{ kind: "no_name_match", paymentCount: 0 }] } });
  expect(world.locked).toEqual([]);
});

test("answers no_buyer_name, single_word_name and noticed from the unlocked report without locking the order", async () => {
  const world = createWorld();
  world.addOrder(1, 25, undefined, null); world.addOrder(2, 25, undefined, "Rosa"); world.addOrder(3, 30);
  for (const n of [1, 2, 3]) world.addReport(n);
  world.addWallet(1, 25, undefined, "482", "Rosa Huamán Díaz"); world.addWallet(2, 20);
  await run(world, reportSeed(3));
  world.locked.length = 0;
  expect(await kinds(world, reportSeed(1))).toEqual(["no_buyer_name"]);
  expect(await kinds(world, reportSeed(2))).toEqual(["single_word_name"]);
  expect(await kinds(world, reportSeed(3))).toEqual(["noticed"]);
  expect(world.locked).toEqual([]);
});

test("answers single_word_name for a one-word buyer name and no_buyer_name without one", async () => {
  const world = createWorld();
  world.addOrder(1, 25, undefined, "Rosa de la"); world.addOrder(2, 25, undefined, "  "); world.addReport(1); world.addReport(2); world.addWallet(1);
  expect(await kinds(world, reportSeed(1))).toEqual(["single_word_name"]);
  expect(await kinds(world, reportSeed(2))).toEqual(["no_buyer_name"]);
  expect(world.wallet(1)?.consumed).toBe(false);
});

test("answers no_name_rules for a company whose country has no rules", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  for (const seed of [reportSeed(1), walletSeed(1)])
    expect(await matchWalletPayment(seed, access, null, world.matchDeps)).toMatchObject({ success: true, data: { outcomes: [{ kind: "no_name_rules" }] } });
  expect(world.transactionCount()).toBe(0);
  expect(world.payment(1).status).toBe("reported");
});

test("answers raced when the seller approved during the evaluation", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  const approving = { ...world.matchDeps, findEligibleReportsBefore: async (...args: Parameters<typeof world.matchDeps.findEligibleReportsBefore>) => {
    world.setOrder({ ...world.order(1), cancelled: true, cancelledAt: new Date() });
    return world.matchDeps.findEligibleReportsBefore(...args);
  } };
  expect(await kinds(world, reportSeed(1), approving)).toEqual(["raced"]);
  expect(world.wallet(1)?.consumed).toBe(false);
  expect(world.published).toEqual([]);
});

test("answers raced when the read payment was used meanwhile", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  const stale = await world.matchDeps.findPairablePayments({ since: minutes(-60), after: new Date(0), currency: "PEN" });
  await world.confirmDeps.consumeWalletPayment(walletId(1), new Date(0), new Date());
  expect(await kinds(world, reportSeed(1), { ...world.matchDeps, findPairablePayments: async () => stale })).toEqual(["raced"]);
  expect(world.payment(1).status).toBe("reported");
  expect(world.published).toEqual([]);
});

test("fails without retry when the sender key is missing", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  const missing = { code: "WALLET_PAYMENT_KEY_MISSING" as const, message: "key" };
  expect(await run(world, reportSeed(1), { ...world.matchDeps, findPairablePayments: async () => err(missing) })).toEqual(err(missing));
  expect(await run(world, walletSeed(1), { ...world.matchDeps, findPairablePayment: async () => err(missing) })).toEqual(err(missing));
  expect(world.payment(1).status).toBe("reported");
});

test("does nothing when the report was decided before matching", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  await run(world, reportSeed(1));
  world.addWallet(2);
  expect(await kinds(world, reportSeed(1))).toEqual(["not_eligible"]);
  expect(world.wallet(2)?.consumed).toBe(false);
});

test("does nothing for a cancelled order and for an order with a confirmed partial payment", async () => {
  const cancelled = createWorld();
  cancelled.addOrder(1); cancelled.addReport(1); cancelled.addWallet(1);
  cancelled.setOrder({ ...cancelled.order(1), cancelled: true, cancelledAt: new Date() });
  expect(await kinds(cancelled, reportSeed(1))).toEqual(["not_eligible"]);
  const partial = createWorld();
  partial.addOrder(7); partial.addReport(7); partial.addWallet(1);
  const order = partial.order(7);
  partial.setOrder({ ...order, payments: [...order.payments, { id: "00000000-0000-4000-8000-000000000999" as never, orderId: order.id, status: "confirmed",
    amount: { amount: 10, currency: "PEN" }, method: "digital_wallet", deductStockIfPartial: false, data: { confirmedAt: new Date(), confirmedBy: { kind: "legacy" }, evidence: { kind: "manual" } } }] });
  expect(await kinds(partial, reportSeed(7))).toEqual(["not_eligible"]);
  expect([cancelled.wallet(1)?.consumed, partial.wallet(1)?.consumed]).toEqual([false, false]);
});

test("rolls back without consuming the read payment when the confirmation is refused", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  const refused = { ...world.matchDeps, confirm: async (input: Parameters<typeof world.confirmStep>[0]) => {
    await world.confirmDeps.consumeWalletPayment(input.walletPaymentId, new Date(0), new Date());
    return err({ code: "PAYMENT_EXCEEDS_BALANCE" as const, message: "Payment exceeds the pending balance", balanceDue: { amount: 10, currency: "PEN" as const } });
  } };
  expect(await run(world, reportSeed(1), refused)).toMatchObject({ success: false, error: { code: "PAYMENT_EXCEEDS_BALANCE" } });
  expect(world.wallet(1)?.consumed).toBe(false);
  expect(world.payment(1).status).toBe("reported");
});

test("returns a retryable failure when persistence is unavailable and keeps the report pending", async () => {
  const world = createWorld({ failPersistence: true });
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  expect(await run(world, reportSeed(1))).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect(await run(world, walletSeed(1))).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect(world.payment(1).status).toBe("reported");
  expect(ok(undefined).success).toBe(true);
});

const yapeRosa = { id: "00000000-0000-4000-8000-0000000009a1" as never, name: "Yape Rosa", kind: "digital_wallet" as const, provider: "Yape", holder: "Rosa Díaz", walletProvider: "yape" as const };
const yapeCarla = { ...yapeRosa, id: "00000000-0000-4000-8000-0000000009a2" as never, name: "Yape Carla", holder: "Carla Díaz" };

test("attaches the single current wallet of the provider on an automatic confirmation", async () => {
  const world = createWorld();
  world.addOrder(1, 25, undefined, "Lucia Quispe"); world.addReport(1); world.addWallet(1, 25, undefined, null); world.addWalletMethod(yapeRosa);
  expect(await run(world, reportSeed(1))).toMatchObject({ success: true, data: { outcomes: [{ kind: "confirmed", paymentMethodAttached: true }] } });
  expect(world.payment(1)).toMatchObject({ status: "confirmed", method: "digital_wallet", walletProvider: "yape",
    paymentMethod: { id: yapeRosa.id, name: "Yape Rosa", kind: "digital_wallet", provider: "Yape", holder: "Rosa Díaz" } });
});

test("records only the provider when two current wallets share it", async () => {
  const world = createWorld();
  world.addOrder(1, 25, undefined, "Lucia Quispe"); world.addReport(1); world.addWallet(1, 25, undefined, null); world.addWalletMethod(yapeRosa); world.addWalletMethod(yapeCarla);
  expect(await run(world, reportSeed(1))).toMatchObject({ success: true, data: { outcomes: [{ kind: "confirmed", paymentMethodAttached: false }] } });
  expect(world.payment(1)).toMatchObject({ status: "confirmed", walletProvider: "yape" });
  expect(world.payment(1)).not.toHaveProperty("paymentMethod");
});

test("records only the provider when the company has no wallet of that provider", async () => {
  const world = createWorld();
  world.addOrder(1, 25, undefined, "Lucia Quispe"); world.addReport(1); world.addWallet(1, 25, undefined, null);
  world.addWalletMethod({ ...yapeRosa, provider: "Plin", walletProvider: "plin" });
  expect(await run(world, reportSeed(1))).toMatchObject({ success: true, data: { outcomes: [{ kind: "confirmed", paymentMethodAttached: false }] } });
  expect(world.payment(1)).not.toHaveProperty("paymentMethod");
});
