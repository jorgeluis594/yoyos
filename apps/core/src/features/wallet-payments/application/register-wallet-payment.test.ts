import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import {
  registerWalletPayment, type RegisterWalletPaymentDependencies, type RegisterWalletPaymentInput, type SellerAccess,
} from "@core/src/features/wallet-payments/application/register-wallet-payment";
import type { CompanyId, SenderName, UserId, WalletPaymentId } from "@core/src/features/wallet-payments/domain/wallet-payment";

const now = new Date("2026-12-07T10:43:00Z");
const access: SellerAccess = { companyId: "company-a" as CompanyId, userId: "seller" as UserId };
const input = (overrides: Partial<RegisterWalletPaymentInput> = {}): RegisterWalletPaymentInput => ({
  id: "00000000-0000-4000-8000-000000000001" as WalletPaymentId, provider: "yape", amount: { amount: 25, currency: "PEN" },
  senderName: "Lucía Quispe" as SenderName, code: null, occurredAt: new Date("2026-12-07T10:42:00Z"), ...overrides,
});

function dependencies(overrides: Partial<RegisterWalletPaymentDependencies> = {}) {
  const deps = {
    readerProviders: vi.fn(async () => ok(["yape", "plin"] as const)),
    transaction: vi.fn(async (_company, work) => work()),
    insertWalletPayment: vi.fn(async () => ok("inserted" as const)),
    findWalletPaymentState: vi.fn(async () => ok({ consumed: false })),
    publishWalletPaymentReceived: vi.fn(async () => ok(undefined)),
    clock: () => now,
    ...overrides,
  } satisfies RegisterWalletPaymentDependencies;
  return deps;
}

test("stores a new read payment and publishes wallet_payment_received", async () => {
  const deps = dependencies();
  const result = await registerWalletPayment(input(), access, deps);
  expect(result).toEqual(ok({ status: "created", receivedAt: now }));
  expect(deps.insertWalletPayment).toHaveBeenCalledWith(expect.objectContaining({ id: input().id, receivedAt: now, occurredAt: input().occurredAt }));
  expect(deps.publishWalletPaymentReceived).toHaveBeenCalledWith({ companyId: access.companyId, walletPaymentId: input().id });
});

test("answers duplicate for a repeated id and publishes again while it is unused", async () => {
  const deps = dependencies({ insertWalletPayment: vi.fn(async () => ok("exists" as const)) });
  expect(await registerWalletPayment(input(), access, deps)).toEqual(ok({ status: "duplicate", receivedAt: now }));
  expect(deps.publishWalletPaymentReceived).toHaveBeenCalledTimes(1);
});

test("answers duplicate without publishing for a used read payment", async () => {
  const deps = dependencies({ insertWalletPayment: vi.fn(async () => ok("exists" as const)), findWalletPaymentState: vi.fn(async () => ok({ consumed: true })) });
  expect(await registerWalletPayment(input(), access, deps)).toEqual(ok({ status: "duplicate", receivedAt: now }));
  expect(deps.publishWalletPaymentReceived).not.toHaveBeenCalled();
});

test("answers expired and stores nothing for a payment read more than one hour ago", async () => {
  const deps = dependencies();
  const result = await registerWalletPayment(input({ occurredAt: new Date("2026-12-07T09:20:00Z") }), access, deps);
  expect(result).toEqual(ok({ status: "expired", receivedAt: now }));
  expect(deps.transaction).not.toHaveBeenCalled();
  expect(deps.insertWalletPayment).not.toHaveBeenCalled();
  expect(deps.publishWalletPaymentReceived).not.toHaveBeenCalled();
});

test("clamps a payment time slightly in the future to the reception time", async () => {
  const deps = dependencies();
  await registerWalletPayment(input({ occurredAt: new Date("2026-12-07T10:46:00Z") }), access, deps);
  expect(deps.insertWalletPayment).toHaveBeenCalledWith(expect.objectContaining({ occurredAt: now }));
});

test("rejects a payment time more than five minutes in the future", async () => {
  const deps = dependencies();
  const result = await registerWalletPayment(input({ occurredAt: new Date("2026-12-07T10:48:01Z") }), access, deps);
  expect(result).toMatchObject({ success: false, error: { code: "INVALID_WALLET_PAYMENT" } });
  expect(deps.insertWalletPayment).not.toHaveBeenCalled();
});

test("rejects an amount that is not positive with at most two decimals", async () => {
  for (const amount of [0, -1, 25.123]) {
    const result = await registerWalletPayment(input({ amount: { amount, currency: "PEN" } }), access, dependencies());
    expect(result).toMatchObject({ success: false, error: { code: "INVALID_WALLET_PAYMENT" } });
  }
});

test("refuses a company whose country has no payment reader", async () => {
  const deps = dependencies({ readerProviders: vi.fn(async () => ok(null)) });
  expect(await registerWalletPayment(input(), access, deps)).toMatchObject({ success: false, error: { code: "WALLET_READER_UNAVAILABLE" } });
  const noPlin = dependencies({ readerProviders: vi.fn(async () => ok(["yape"] as const)) });
  expect(await registerWalletPayment(input({ provider: "plin" }), access, noPlin)).toMatchObject({ success: false, error: { code: "WALLET_READER_UNAVAILABLE" } });
  expect(deps.insertWalletPayment).not.toHaveBeenCalled();
});

test("refuses an id that belongs to another company", async () => {
  const deps = dependencies({ insertWalletPayment: vi.fn(async () => ok("exists" as const)), findWalletPaymentState: vi.fn(async () => ok(null)) });
  expect(await registerWalletPayment(input(), access, deps)).toMatchObject({ success: false, error: { code: "WALLET_PAYMENT_CONFLICT" } });
  expect(deps.publishWalletPaymentReceived).not.toHaveBeenCalled();
});

test("answers publication failed when the event cannot be published", async () => {
  const deps = dependencies({ publishWalletPaymentReceived: vi.fn(async () => err({ code: "EVENT_BUS_UNAVAILABLE" as const, message: "down" })) });
  expect(await registerWalletPayment(input(), access, deps)).toMatchObject({ success: false, error: { code: "EVENT_PUBLICATION_FAILED" } });
});

test("answers persistence unavailable when the store fails", async () => {
  const deps = dependencies({ insertWalletPayment: vi.fn(async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" })) });
  expect(await registerWalletPayment(input(), access, deps)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect(deps.publishWalletPaymentReceived).not.toHaveBeenCalled();
});
