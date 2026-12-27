import { keptChargeOf, keptIn } from "../testing/charge-fixtures";
import { memoryStorage } from "../testing/memory-storage";
import { variantOf } from "../testing/sale-fixtures";
import { createKeptChargeStore, partBytes, partsOf } from "./kept-charge-store";

const access = { companyId: "company", personId: "seller" };
const head = "yoyos_store_charge_company_seller";
const lines = Array.from({ length: 100 }, (_, index) => ({ variant: variantOf(index, `Polo «niño» 👕 ${index}`, 45), quantity: 2, short: null, unavailable: false }));

test("a hundred lines are kept in parts and read back equal", async () => {
  const storage = memoryStorage();
  const store = createKeptChargeStore(storage);
  const charge = keptChargeOf(0, { lines });
  expect(await store.keep(access, charge)).toBe(true);
  expect(storage.values.size).toBeGreaterThan(10);
  for (const value of storage.values.values()) expect(new TextEncoder().encode(value).length).toBeLessThanOrEqual(partBytes);
  expect(await keptIn(store, access)).toEqual({ orderId: charge.attempt.orderId, voucher: "sales_note", charge });
  await store.forget(access, charge.attempt.orderId);
  expect(storage.values.size).toBe(0);
});

test("a part never cuts a character", () => {
  const text = "👕ñ€a".repeat(1000);
  expect(partsOf(text).join("")).toBe(text);
  for (const part of partsOf(text)) expect(part).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
});

test("a write cut in the middle leaves the previous charge readable", async () => {
  const storage = memoryStorage();
  const store = createKeptChargeStore(storage);
  const first = keptChargeOf();
  await store.keep(access, first);
  const cut = createKeptChargeStore({ ...storage, setItemAsync: async (key: string, value: string) => {
    if (key === head) throw new Error("cut");
    await storage.setItemAsync(key, value);
  } });
  expect(await cut.keep(access, keptChargeOf(1, { lines }))).toBe(false);
  expect((await keptIn(store, access))?.charge).toEqual(first);
});

test("another account does not see the kept charge", async () => {
  const store = createKeptChargeStore(memoryStorage());
  await store.keep(access, keptChargeOf());
  expect(await keptIn(store, { companyId: "company", personId: "other" })).toBeNull();
  expect(store.has(access)).toBe(true);
  expect(store.has({ companyId: "company", personId: "other" })).toBe(false);
});

test("what a cut deletion left is emptied when the sale opens", async () => {
  const storage = memoryStorage();
  const store = createKeptChargeStore(storage);
  await store.keep(access, keptChargeOf(0, { lines }));
  storage.values.delete(head);
  await keptIn(store, access);
  expect(storage.values.size).toBe(0);
});

test("forgetting a charge that is no longer the kept one leaves the kept one", async () => {
  const store = createKeptChargeStore(memoryStorage());
  const current = keptChargeOf(1);
  await store.keep(access, current);
  await store.forget(access, keptChargeOf().attempt.orderId);
  expect((await keptIn(store, access))?.charge).toEqual(current);
  expect(store.has(access)).toBe(true);
});

test("an older charge forgotten while the next one is being kept does not take it along", async () => {
  const storage = memoryStorage();
  const store = createKeptChargeStore(storage);
  const older = keptChargeOf(0, { lines });
  const next = keptChargeOf(1, { lines });
  await store.keep(access, older);
  await Promise.all([store.forget(access, older.attempt.orderId), store.keep(access, next)]);
  expect((await keptIn(store, access))?.charge).toEqual(next);
});

test("a phone that cannot be read is a failure, and an empty one has nothing kept", async () => {
  const storage = memoryStorage();
  expect(await createKeptChargeStore(storage).read(access)).toEqual({ success: true, data: null });
  const locked = createKeptChargeStore({ ...storage, getItemAsync: async () => { throw new Error("locked"); } });
  expect(await locked.read(access)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});
