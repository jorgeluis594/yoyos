import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { UserId } from "@core/src/features/orders/domain/order";
import { listWalletCandidates, type ListWalletCandidatesDependencies, type WalletCandidate } from "@core/src/features/orders/application/list-wallet-candidates";
import { companyId, createWorld, now, orderIdOf, paymentIdOf, walletId } from "@core/src/features/orders/application/wallet-match-fixtures";

const access = { companyId, userId: "seller-1" as UserId };
const input = { orderId: orderIdOf(1), paymentId: paymentIdOf(1) };
const candidate = (n: number, minute: number): WalletCandidate => ({ id: walletId(n), provider: "yape", amount: { amount: 25, currency: "PEN" },
  senderName: `Lucía ${n}`, code: String(480 + n), occurredAt: new Date(`2026-12-07T10:${minute}:00Z`) });

function depsOf(world: ReturnType<typeof createWorld>, candidates: readonly WalletCandidate[]): ListWalletCandidatesDependencies {
  return { findReportForMatch: world.matchDeps.findReportForMatch, findAvailableWalletPaymentsWithSender: async () => ok(candidates), clock: () => now };
}

test("lists the candidates of a pending report newest first with sender and code", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1);
  const older = candidate(1, 35);
  const newer = candidate(2, 42);
  const beforeOrder = { ...candidate(3, 20) };
  expect(await listWalletCandidates(input, access, depsOf(world, [older, newer, beforeOrder]))).toEqual(ok([newer, older]));
});

test("lists nothing for a report that is no longer pending", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1); world.addWallet(1);
  await world.confirmStep({ companyId, ...input, walletPaymentId: walletId(1), actor: { kind: "system" }, mode: "automatic" });
  expect(await listWalletCandidates(input, access, depsOf(world, [candidate(2, 42)]))).toEqual(ok([]));
});

test("lists nothing for an order with a confirmed payment", async () => {
  const world = createWorld();
  world.addOrder(1); world.addReport(1);
  const order = world.order(1);
  world.setOrder({ ...order, payments: [...order.payments, { id: "00000000-0000-4000-8000-000000000999" as never, orderId: order.id, status: "confirmed",
    amount: { amount: 10, currency: "PEN" }, method: "digital_wallet", deductStockIfPartial: false, data: { confirmedAt: now, confirmedBy: { kind: "legacy" }, evidence: { kind: "manual" } } }] });
  expect(await listWalletCandidates(input, access, depsOf(world, [candidate(2, 42)]))).toEqual(ok([]));
});

test("answers order not found for an order of another company or a missing report", async () => {
  const world = createWorld();
  expect(await listWalletCandidates(input, access, depsOf(world, []))).toMatchObject({ success: false, error: { code: "ORDER_NOT_FOUND" } });
});
