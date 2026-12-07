import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import type { AppError, Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import {
  consumeWalletPayment, deleteExpiredWalletPaymentBatch, findAvailableWalletPayment, findAvailableWalletPayments, findAvailableWalletPaymentsWithSender,
  insertWalletPayment, listCompaniesWithExpiredWalletPayments,
} from "@core/src/features/wallet-payments/infrastructure/wallet-payment-repository";
import type { CompanyId, SenderName, WalletPaymentCode, WalletPaymentEvent, WalletPaymentId } from "@core/src/features/wallet-payments/domain/wallet-payment";

const companyA = randomUUID() as CompanyId;
const companyB = randomUUID() as CompanyId;
const minute = 60_000;
const now = () => Date.now();
/** Prisma queries are lazy: they must be awaited inside the tenant context. */
const inTenant = <T>(company: string, work: () => PromiseLike<T>): Promise<T> => withTenantIsolation(company, async () => await work());
const inTransaction = <T extends Result<unknown, AppError>>(company: string, work: () => Promise<T>): Promise<T> => withTenantIsolation(company, () => withinTransaction(work));

function event(overrides: Partial<WalletPaymentEvent> = {}): WalletPaymentEvent {
  return { id: randomUUID() as WalletPaymentId, provider: "yape", amount: { amount: 25, currency: "PEN" }, senderName: "Lucía Quispe" as SenderName, code: "482" as WalletPaymentCode,
    occurredAt: new Date(now() - 5 * minute), receivedAt: new Date(now()), ...overrides };
}
const store = (company: string, payment: WalletPaymentEvent) => inTransaction(company, () => insertWalletPayment(payment));
const since = () => new Date(now() - 60 * minute);

beforeAll(async () => {
  for (const id of [companyA, companyB]) await inTenant(id, async () => { await prisma.company.create({ data: { id, name: "Wallet repository", country: "PE" } }); });
});
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => {
  for (const id of [companyA, companyB]) await inTenant(id, async () => {
    await prisma.$executeRaw`DELETE FROM "WalletPaymentEvent"`;
    await prisma.company.delete({ where: { id } });
  });
});

test("stores the sender name encrypted and reads it back with the key", async () => {
  const payment = event();
  expect(await store(companyA, payment)).toEqual({ success: true, data: "inserted" });
  const raw = await inTenant(companyA, () => prisma.$queryRaw<{ bytes: Buffer }[]>`SELECT "senderName" AS bytes FROM "WalletPaymentEvent" WHERE "id" = ${payment.id}::uuid`);
  expect(raw[0].bytes.toString("latin1")).not.toContain("Quispe");
  const read = await inTenant(companyA, () => findAvailableWalletPaymentsWithSender(payment.amount, since()));
  expect(read).toMatchObject({ success: true, data: [{ id: payment.id, senderName: "Lucía Quispe", code: "482", provider: "yape", amount: { amount: 25, currency: "PEN" } }] });
  expect(await store(companyA, payment)).toEqual({ success: true, data: "exists" });
});

test("never returns read payments of another company", async () => {
  const payment = event({ amount: { amount: 41.5, currency: "PEN" } });
  await store(companyA, payment);
  expect(await inTenant(companyB, () => findAvailableWalletPayments(payment.amount, since()))).toEqual({ success: true, data: [] });
  expect(await inTenant(companyB, () => findAvailableWalletPayment(payment.id, since()))).toEqual({ success: true, data: null });
  expect(await inTenant(companyB, () => findAvailableWalletPaymentsWithSender(payment.amount, since()))).toEqual({ success: true, data: [] });
  const found = await inTenant(companyA, () => findAvailableWalletPayments(payment.amount, since()));
  expect(found).toMatchObject({ success: true, data: [{ id: payment.id }] });
});

test("matches the amount to the cent and leaves out used payments and payments older than the window", async () => {
  const amount = { amount: 52.3, currency: "PEN" as const };
  const fresh = event({ amount });
  const old = event({ amount, occurredAt: new Date(now() - 61 * minute) });
  await store(companyA, fresh);
  await store(companyA, old);
  await store(companyA, event({ amount: { amount: 52.31, currency: "PEN" } }));
  const found = await inTenant(companyA, () => findAvailableWalletPayments(amount, since()));
  expect(found).toMatchObject({ success: true, data: [{ id: fresh.id }] });
  expect(found.success && found.data).toHaveLength(1);
});

test("consumes a read payment once, returns its amount, provider and code, and clears them in the row", async () => {
  const payment = event({ amount: { amount: 63, currency: "PEN" }, provider: "plin", code: null });
  await store(companyA, payment);
  const consumedAt = new Date();
  const consumed = await inTransaction(companyA, () => consumeWalletPayment(payment.id, since(), consumedAt));
  expect(consumed).toEqual({ success: true, data: { provider: "plin", amount: { amount: 63, currency: "PEN" }, code: null, occurredAt: payment.occurredAt } });
  const row = await inTenant(companyA, () => prisma.$queryRaw<{ amount: unknown; senderName: unknown; code: unknown; consumedAt: Date | null; occurredAt: Date }[]>`
    SELECT "amount", "senderName", "code", "consumedAt", "occurredAt" FROM "WalletPaymentEvent" WHERE "id" = ${payment.id}::uuid`);
  expect(row[0]).toMatchObject({ amount: null, senderName: null, code: null });
  expect(row[0].consumedAt).not.toBeNull();
  expect(row[0].occurredAt).toEqual(payment.occurredAt);
});

test("keeps the code out of the row when a payment with a code is used", async () => {
  const payment = event({ amount: { amount: 64, currency: "PEN" } });
  await store(companyA, payment);
  const consumed = await inTransaction(companyA, () => consumeWalletPayment(payment.id, since(), new Date()));
  expect(consumed).toMatchObject({ success: true, data: { code: "482" } });
  const row = await inTenant(companyA, () => prisma.$queryRaw<{ code: string | null }[]>`SELECT "code" FROM "WalletPaymentEvent" WHERE "id" = ${payment.id}::uuid`);
  expect(row[0].code).toBeNull();
});

test("a second consumption of the same read payment returns nothing", async () => {
  const payment = event({ amount: { amount: 71, currency: "PEN" } });
  await store(companyA, payment);
  await inTransaction(companyA, () => consumeWalletPayment(payment.id, since(), new Date()));
  expect(await inTransaction(companyA, () => consumeWalletPayment(payment.id, since(), new Date()))).toEqual({ success: true, data: null });
  expect(await inTenant(companyA, () => findAvailableWalletPayments(payment.amount, since()))).toEqual({ success: true, data: [] });
});

test("deletes rows older than one hour and keeps newer ones, and company B's deletion never reads company A's rows", async () => {
  const old = event({ amount: { amount: 82, currency: "PEN" }, occurredAt: new Date(now() - 61 * minute) });
  const recent = event({ amount: { amount: 83, currency: "PEN" } });
  await store(companyA, old);
  await store(companyA, recent);
  const cutoff = new Date(now() - 60 * minute);
  const listed = await listCompaniesWithExpiredWalletPayments(cutoff);
  expect(listed).toMatchObject({ success: true });
  expect(listed.success && listed.data).toContain(companyA);
  expect(listed.success && listed.data).not.toContain(companyB);
  expect(await inTransaction(companyB, () => deleteExpiredWalletPaymentBatch(companyB, cutoff, 500))).toEqual({ success: true, data: 0 });
  const deleted = await inTransaction(companyA, () => deleteExpiredWalletPaymentBatch(companyA, cutoff, 500));
  expect(deleted.success && deleted.data).toBeGreaterThanOrEqual(1);
  const left = await inTenant(companyA, () => prisma.$queryRaw<{ id: string }[]>`SELECT "id" FROM "WalletPaymentEvent" WHERE "id" IN (${old.id}::uuid, ${recent.id}::uuid)`);
  expect(left).toEqual([{ id: recent.id }]);
});

test("skips and reports a row whose sender cannot be decrypted", async () => {
  const bad = event({ amount: { amount: 91, currency: "PEN" } });
  const good = event({ amount: { amount: 91, currency: "PEN" }, occurredAt: new Date(now() - 6 * minute) });
  await store(companyA, bad);
  await store(companyA, good);
  await inTenant(companyA, () => prisma.$executeRaw`UPDATE "WalletPaymentEvent" SET "senderName" = pgp_sym_encrypt('x', 'another key') WHERE "id" = ${bad.id}::uuid`);
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  const outside = await inTenant(companyA, () => findAvailableWalletPaymentsWithSender(bad.amount, since()));
  expect(outside).toMatchObject({ success: true, data: [{ id: good.id }] });
  expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "wallet_payment_stored_invalid", walletPaymentId: bad.id, stage: "decrypt" }), expect.any(String));
  const inside = await inTransaction(companyA, () => findAvailableWalletPaymentsWithSender(bad.amount, since()));
  expect(inside).toMatchObject({ success: true, data: [{ id: good.id }] });
});
