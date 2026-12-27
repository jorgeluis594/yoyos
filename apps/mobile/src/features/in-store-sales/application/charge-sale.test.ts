import { createKeptChargeStore } from "../infrastructure/kept-charge-store";
import { keptChargeOf, keptIn, saleOf } from "../testing/charge-fixtures";
import { memoryStorage } from "../testing/memory-storage";
import type { SaleRead, Sending } from "../domain/settled-charge";
import { chargeSale, type ChargeDependencies } from "./charge-sale";
import { discardCharge, resumeCharge } from "./resume-charge";

const access = { companyId: "company", personId: "seller" };
const missing: SaleRead = { kind: "missing" };
const unreadable: SaleRead = { kind: "unreadable", reason: "no_answer" };

function setup({ send = { kind: "lost" }, reads = [missing], online = true }: Readonly<{ send?: Sending; reads?: SaleRead[]; online?: boolean }> = {}) {
  const storage = memoryStorage();
  const store = createKeptChargeStore(storage);
  let now = 0;
  const queue = [...reads];
  const deps = {
    isOnline: jest.fn(async () => online), readKept: store.read, keep: jest.fn(store.keep), forget: jest.fn(store.forget),
    send: jest.fn(async (): Promise<Sending> => send), readSale: jest.fn(async (): Promise<SaleRead> => queue.length > 1 ? queue.shift()! : queue[0]!),
    requestVoucher: jest.fn(async (): Promise<"issued" | "failed" | "unknown" | "lost"> => "issued"),
    clock: () => now, wait: jest.fn(async (ms: number) => { now += ms; }), returnedAt: () => null,
  } satisfies ChargeDependencies;
  return { deps, store, storage, pass: (ms: number) => { now += ms; } };
}

const charge = keptChargeOf();
const found: SaleRead = { kind: "found", sale: saleOf(charge) };

test("without connection nothing is kept or sent", async () => {
  const { deps, storage } = setup({ online: false });
  expect(await chargeSale(charge, access, deps)).toEqual({ kind: "not_sent" });
  expect(storage.values.size).toBe(0);
  expect(deps.send).not.toHaveBeenCalled();
});

test("a charge that cannot be kept is not sent", async () => {
  const { deps } = setup();
  deps.keep.mockResolvedValue(false);
  expect(await chargeSale(charge, access, deps)).toEqual({ kind: "cannot_keep" });
  expect(deps.send).not.toHaveBeenCalled();
});

test("a lost answer ends as recorded when the sale is found", async () => {
  const { deps, store } = setup({ reads: [found] });
  expect(await chargeSale(charge, access, deps)).toEqual({ kind: "recorded", sale: saleOf(charge), voucher: "issued" });
  expect(await keptIn(store, access)).toBeNull();
});

test("only not found in the last read means not recorded", async () => {
  const lastMissing = setup({ reads: [unreadable, unreadable, missing] });
  expect(await chargeSale(charge, access, lastMissing.deps)).toEqual({ kind: "not_recorded" });
  expect(await keptIn(lastMissing.store, access)).not.toBeNull();

  const lastUnreadable = setup({ reads: [missing, missing, missing, missing, missing, unreadable] });
  expect(await chargeSale(charge, access, lastUnreadable.deps)).toEqual({ kind: "unverified", reason: "no_answer" });
});

test("a sending cut by its timeout is still verified for ten seconds", async () => {
  const { deps, pass } = setup();
  deps.send.mockImplementation(async () => { pass(15_000); return { kind: "lost" }; });
  await chargeSale(charge, access, deps);
  expect(deps.readSale).toHaveBeenCalledTimes(6);
});

test("a sale recorded while it is verified ends as charged", async () => {
  const { deps } = setup({ reads: [missing, missing, found] });
  expect(await chargeSale(charge, access, deps)).toMatchObject({ kind: "recorded", sale: { number: 1042 } });
});

test("the kept charge is deleted after its voucher ends, whatever the outcome", async () => {
  for (const answers of [["issued"], ["failed"], ["lost", "lost"]] as const) {
    const { deps, store } = setup({ send: { kind: "recorded", sale: saleOf(charge) } });
    for (const answer of answers) deps.requestVoucher.mockResolvedValueOnce(answer);
    const settled = await chargeSale(charge, access, deps);
    expect(settled).toMatchObject({ voucher: answers[0] === "lost" ? "unknown" : answers[0] });
    expect(deps.requestVoucher).toHaveBeenCalledTimes(answers.length);
    expect(await keptIn(store, access)).toBeNull();
  }
});

test("a refused charge is deleted from the phone", async () => {
  const { deps, store } = setup({ send: { kind: "refused", error: { code: "REGISTER_CLOSED" } } });
  expect(await chargeSale(charge, access, deps)).toEqual({ kind: "refused", error: { code: "REGISTER_CLOSED" } });
  expect(await keptIn(store, access)).toBeNull();
  expect(deps.readSale).not.toHaveBeenCalled();
});

test("a refusal after a lost answer reads the sale before deleting it", async () => {
  const refused: Sending = { kind: "refused", error: { code: "INSUFFICIENT_STOCK", lines: [] } };
  for (const [read, expected, kept] of [[found, "recorded", false], [missing, "refused", false], [unreadable, "unverified", true]] as const) {
    const { deps, store } = setup({ send: refused, reads: [read] });
    await store.keep(access, charge);
    expect(await chargeSale(charge, access, deps)).toMatchObject({ kind: expected });
    expect(await keptIn(store, access) !== null).toBe(kept);
  }
});

test("an order id already used is settled by reading the sale", async () => {
  const { deps } = setup({ send: { kind: "recorded_before" }, reads: [found] });
  expect(await chargeSale(charge, access, deps)).toMatchObject({ kind: "recorded" });
});

test("discarding after a lost answer shows the sale when it was recorded", async () => {
  const { deps, store } = setup({ reads: [found] });
  await store.keep(access, charge);
  expect(await discardCharge(access, deps)).toMatchObject({ kind: "recorded", charge: { sent: { change: { amount: 51 } } }, settled: { sale: { number: 1042 } } });
  expect(await keptIn(store, access)).toBeNull();
});

test("discarding deletes a sale that does not exist", async () => {
  const { deps, store } = setup();
  await store.keep(access, charge);
  expect(await discardCharge(access, deps)).toEqual({ kind: "discarded" });
  expect(await keptIn(store, access)).toBeNull();
});

test("discarding without connection leaves the charge kept", async () => {
  for (const options of [{ online: false }, { reads: [unreadable] }]) {
    const { deps, store } = setup(options);
    await store.keep(access, charge);
    expect(await discardCharge(access, deps)).toEqual({ kind: "kept" });
    expect(await keptIn(store, access)).not.toBeNull();
  }
});

test("a sale discarded unread is settled before another one takes its place", async () => {
  const other = keptChargeOf(1);
  const unread = setup({ reads: [unreadable] });
  await unread.store.keep(access, charge);
  expect(await chargeSale(other, access, unread.deps)).toEqual({ kind: "not_sent" });
  expect((await keptIn(unread.store, access))?.orderId).toBe(charge.attempt.orderId);

  const recorded = setup({ send: { kind: "recorded", sale: saleOf(other) }, reads: [found] });
  await recorded.store.keep(access, charge);
  expect(await chargeSale(other, access, recorded.deps)).toMatchObject({ kind: "recorded", sale: { orderId: other.attempt.orderId } });
  expect(recorded.deps.requestVoucher).toHaveBeenCalledTimes(2);
});

test("a resumed charge requests its voucher with the kept document id", async () => {
  const { deps, store } = setup({ reads: [found] });
  await store.keep(access, charge);
  await resumeCharge(access, deps);
  expect(deps.requestVoucher).toHaveBeenCalledWith(charge.attempt.orderId, charge.attempt.documentId, { kind: "sales_note" }, "");
});

test("unreadable parts still verify the sale by its id", async () => {
  const { deps, store, storage } = setup({ reads: [found] });
  await store.keep(access, charge);
  storage.values.set("yoyos_store_charge_company_seller_a_0", "{");
  expect(await resumeCharge(access, deps)).toMatchObject({ kept: { charge: null }, settled: { kind: "recorded", voucher: "unknown" } });
  expect(deps.requestVoucher).not.toHaveBeenCalled();

  const lost = setup();
  await lost.store.keep(access, charge);
  lost.storage.values.delete("yoyos_store_charge_company_seller_a_0");
  expect(await resumeCharge(access, lost.deps)).toMatchObject({ settled: { kind: "not_recorded" } });
  expect(await keptIn(lost.store, access)).toBeNull();
});

test("leaving while the sale is looked for stops asking and deletes nothing", async () => {
  const { deps, store } = setup();
  const controller = new AbortController();
  deps.wait.mockImplementation(async () => { controller.abort(); });
  await chargeSale(charge, access, deps, { signal: controller.signal });
  expect(deps.readSale).toHaveBeenCalledTimes(1);
  expect(await keptIn(store, access)).not.toBeNull();
});

test("a sale not recorded keeps its ids and is overwritten on confirming again", async () => {
  const { deps, store } = setup();
  await chargeSale(charge, access, deps);
  const corrected = { ...charge, sent: { ...charge.sent, change: null } };
  deps.send.mockResolvedValue({ kind: "recorded", sale: saleOf(charge) });
  deps.requestVoucher.mockImplementation(async () => {
    expect((await keptIn(store, access))?.charge).toEqual(corrected);
    return "issued";
  });
  expect(await chargeSale(corrected, access, deps)).toMatchObject({ kind: "recorded" });
  expect(deps.requestVoucher).toHaveBeenCalledTimes(1);
});

test("an older charge that ends late does not delete the one kept after it", async () => {
  const { deps, store } = setup();
  const next = keptChargeOf(1);
  deps.send.mockImplementation(async () => {
    await store.keep(access, next);
    return { kind: "recorded", sale: saleOf(charge) };
  });
  await chargeSale(charge, access, deps);
  expect((await keptIn(store, access))?.charge).toEqual(next);
});

test("leaving while a refusal is checked keeps the charge", async () => {
  const { deps, store } = setup({ send: { kind: "refused", error: { code: "RATE_LIMITED" } } });
  await store.keep(access, charge);
  const controller = new AbortController();
  deps.readSale.mockImplementation(async () => { controller.abort(); return missing; });
  expect(await chargeSale(charge, access, deps, { signal: controller.signal })).toEqual({ kind: "unverified", reason: "no_answer" });
  expect(await keptIn(store, access)).not.toBeNull();
});

test("an older sale found recorded is told without moving the progress of the new one", async () => {
  const older = keptChargeOf(1);
  const { deps, store } = setup({ send: { kind: "refused", error: { code: "RATE_LIMITED" } }, reads: [{ kind: "found", sale: saleOf(older, 1041) }] });
  await store.keep(access, older);
  const progress = { onIssuing: jest.fn(), onEarlierRecorded: jest.fn() };
  await chargeSale(charge, access, deps, progress);
  expect(progress.onEarlierRecorded).toHaveBeenCalledWith(saleOf(older, 1041));
  expect(progress.onIssuing).not.toHaveBeenCalled();
});

test("a kept charge that cannot be read is not «nothing kept»: nothing new is sent or deleted", async () => {
  const { deps, store, storage } = setup();
  await store.keep(access, keptChargeOf(1));
  const before = storage.values.size;
  const broken = createKeptChargeStore({ ...storage, getItemAsync: async () => { throw new Error("locked"); } });
  const locked = { ...deps, readKept: broken.read };
  expect(await chargeSale(charge, access, locked)).toEqual({ kind: "cannot_keep" });
  expect(await discardCharge(access, locked)).toEqual({ kind: "kept" });
  expect(await resumeCharge(access, locked)).toBeNull();
  expect(deps.send).not.toHaveBeenCalled();
  expect(storage.values.size).toBe(before);
  // The same sale goes through once the phone can be read.
  expect(await chargeSale(charge, access, deps)).not.toEqual({ kind: "cannot_keep" });
});

test("a charge the person left before it went out is not sent", async () => {
  const gone = new AbortController();
  gone.abort();
  const before = setup();
  await chargeSale(charge, access, before.deps, { signal: gone.signal });
  expect(before.deps.send).not.toHaveBeenCalled();
  expect(before.storage.values.size).toBe(0);

  const during = setup();
  const leaving = new AbortController();
  during.deps.keep.mockImplementation(async (...args) => { leaving.abort(); return during.store.keep(...args); });
  expect(await chargeSale(charge, access, during.deps, { signal: leaving.signal })).toEqual({ kind: "unverified", reason: "no_answer" });
  expect(during.deps.send).not.toHaveBeenCalled();
});

test("leaving while an emptied sale or its voucher is settled leaves the charge kept", async () => {
  for (const answer of [found, missing]) {
    const { deps, store } = setup();
    await store.keep(access, charge);
    const controller = new AbortController();
    deps.readSale.mockImplementation(async () => { controller.abort(); return answer; });
    expect(await discardCharge(access, deps, { signal: controller.signal })).toEqual({ kind: "kept" });
    expect(await keptIn(store, access)).not.toBeNull();
  }
  const { deps, store } = setup({ send: { kind: "recorded", sale: saleOf(charge) } });
  const controller = new AbortController();
  deps.requestVoucher.mockImplementation(async () => { controller.abort(); return "issued"; });
  expect(await chargeSale(charge, access, deps, { signal: controller.signal })).toEqual({ kind: "unverified", reason: "no_answer" });
  expect(await keptIn(store, access)).not.toBeNull();
});
