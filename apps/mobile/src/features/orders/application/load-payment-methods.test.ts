import { err, ok } from "@shared/functional";
import { createPaymentMethodsCache } from "@mobile/features/orders/infrastructure/payment-methods-cache";
import { createPaymentMethodsLoader } from "@mobile/features/orders/application/load-payment-methods";
import type { ChoosablePaymentMethod, PaymentChoiceState } from "@mobile/features/orders/domain/payment-method-choice";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const company = id(900);
const other = id(901);
const method = (n: number, name = `Yape ${n}`): ChoosablePaymentMethod => ({ id: id(n), name, kind: "digital_wallet", visibleToBuyers: true, walletProvider: "yape" });

function memoryStorage() {
  const values = new Map<string, string>();
  const calls = { get: 0, set: 0, delete: 0, inFlight: 0, maxInFlight: 0 };
  return { values, calls, storage: {
    getItemAsync: async (key: string) => { calls.get += 1; calls.inFlight += 1; calls.maxInFlight = Math.max(calls.maxInFlight, calls.inFlight);
      await Promise.resolve(); calls.inFlight -= 1; return values.get(key) ?? null; },
    setItemAsync: async (key: string, value: string) => { calls.set += 1; if (new TextEncoder().encode(value).length > 2048) throw new Error("too big"); values.set(key, value); },
    deleteItemAsync: async (key: string) => { calls.delete += 1; values.delete(key); },
  } };
}
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));
function setup(list: () => ReturnType<Parameters<typeof createPaymentMethodsLoader>[0]["api"]["list"]>, clock = { at: 1_000_000 }) {
  const store = memoryStorage();
  const cache = createPaymentMethodsCache(store.storage);
  const loader = createPaymentMethodsLoader({ api: { list }, cache, now: () => clock.at });
  const states: PaymentChoiceState[] = [];
  return { store, cache, loader, clock, states, open: (companyId = company) => loader.open(companyId, state => states.push(state)) };
}

test("shows the cached list at once and refreshes it in the background", async () => {
  const list = jest.fn(async () => ok([method(1), method(2)]));
  const { cache, open, states } = setup(list);
  await cache.save(company, [method(1)]);
  open();
  await flush(); await flush();
  expect(states[0]).toEqual({ kind: "loading" });
  expect(states[1]).toEqual({ kind: "loaded", methods: [method(1)], source: "cache" });
  expect(states.at(-1)).toEqual({ kind: "loaded", methods: [method(1), method(2)], source: "server" });
  expect(list).toHaveBeenCalledTimes(1);
});

test("shows the load error with Reintentar when no list was ever loaded and core is unreachable", async () => {
  let reachable = false;
  const { open, states } = setup(async () => reachable ? ok([method(1)]) : err({ code: "UNAVAILABLE", message: "down" }));
  const handle = open();
  await flush(); await flush();
  expect(states.at(-1)).toEqual({ kind: "unavailable" });
  reachable = true;
  handle.retry();
  await flush(); await flush();
  expect(states.at(-2)).toEqual({ kind: "loading" });
  expect(states.at(-1)).toMatchObject({ kind: "loaded", source: "server" });
});

test("offers the catalog offline when the cached list is empty", async () => {
  const { cache, open, states } = setup(async () => err({ code: "UNAVAILABLE", message: "down" }));
  await cache.save(company, []);
  expect(await cache.read(company)).toEqual([]);
  open();
  await flush(); await flush();
  expect(states.at(-1)).toEqual({ kind: "loaded", methods: [], source: "cache" });
});

test("keeps the shown list when a refresh fails", async () => {
  const { cache, open, states } = setup(async () => err({ code: "UNAVAILABLE", message: "down" }));
  await cache.save(company, [method(1)]);
  open();
  await flush(); await flush();
  expect(states.at(-1)).toEqual({ kind: "loaded", methods: [method(1)], source: "cache" });
});

test("deletes the method cache on sign-out", async () => {
  const { cache, loader, open, store } = setup(async () => ok([method(1), method(2)]));
  open();
  await flush(); await flush();
  expect([...store.values.keys()].length).toBe(3);
  await loader.clear();
  expect(store.values.size).toBe(0);
  expect(await cache.read(company)).toBeNull();
  const states: PaymentChoiceState[] = [];
  loader.open(company, state => states.push(state));
  expect(states[0]).toEqual({ kind: "loading" });
});

test("stores 20 methods with long accented names in keys under the SecureStore value limit", async () => {
  const methods = Array.from({ length: 20 }, (_, n) => method(n + 1, `Yape Ñandú Cañete ${"é".repeat(21)}`.slice(0, 40)));
  const { cache, store } = setup(async () => ok(methods));
  await cache.save(company, methods);
  expect(store.values.size).toBe(21);
  for (const value of store.values.values()) expect(new TextEncoder().encode(value).length).toBeLessThan(2048);
  expect(await cache.read(company)).toEqual(methods);
});

test("writes nothing to the cache when the refreshed list equals the cached one", async () => {
  const list = [method(1), method(2)];
  const { cache, store } = setup(async () => ok(list));
  await cache.save(company, list);
  const writes = store.calls.set; const deletes = store.calls.delete;
  await cache.save(company, [method(1), method(2)]);
  expect(store.calls.set).toBe(writes);
  expect(store.calls.delete).toBe(deletes);
  await cache.save(company, [method(1, "Renamed"), method(2)]);
  expect(store.calls.set).toBe(writes + 1);
  await cache.save(company, [method(2)]);
  expect(await cache.read(company)).toEqual([method(2)]);
  expect(store.values.has(`yoyos_payment_method_${company}_${id(1)}`)).toBe(false);
});

test("reads the cached method keys in parallel and reuses the in-memory list between screens", async () => {
  const list = jest.fn(async () => ok([1, 2, 3, 4, 5].map(n => method(n))));
  const { cache, store, open, states } = setup(list);
  await cache.save(company, [1, 2, 3, 4, 5].map(n => method(n)));
  store.calls.maxInFlight = 0;
  await cache.read(company);
  expect(store.calls.maxInFlight).toBe(5);
  open(); await flush(); await flush();
  const readsAfterFirst = store.calls.get;
  open(); await flush(); await flush();
  expect(store.calls.get).toBe(readsAfterFirst);
  expect(states.at(-1)).toMatchObject({ kind: "loaded" });
});

test("refreshes the list once per screen mount and not again within a minute of a successful refresh", async () => {
  const list = jest.fn(async () => ok([method(1)]));
  const { open, clock } = setup(list);
  const first = open(); await flush(); await flush();
  expect(list).toHaveBeenCalledTimes(1);
  first.close();
  clock.at += 30_000;
  open(); await flush(); await flush();
  expect(list).toHaveBeenCalledTimes(1);
  clock.at += 31_000;
  const third = open(); await flush(); await flush();
  expect(list).toHaveBeenCalledTimes(2);
  third.retry(); await flush();
  expect(list).toHaveBeenCalledTimes(3);
});

test("never offers another company's cached methods after switching account", async () => {
  const { cache, loader, open, states } = setup(async () => err({ code: "UNAVAILABLE", message: "down" }));
  await cache.save(company, [method(1)]);
  await loader.clear([company]);
  open(other); await flush(); await flush();
  expect(states.at(-1)).toEqual({ kind: "unavailable" });
  expect(await cache.read(company)).toBeNull();
});

test("a method that cannot be deleted keeps the index, and clearing again deletes both", async () => {
  const store = memoryStorage();
  let locked = true;
  const cache = createPaymentMethodsCache({ ...store.storage, deleteItemAsync: async (key) => {
    if (locked && key.endsWith(id(2))) throw new Error("locked");
    await store.storage.deleteItemAsync(key);
  } });
  await cache.save(company, [method(1), method(2)]);
  await expect(cache.clear(company)).rejects.toThrow();
  expect(store.values.size).toBe(2);
  locked = false;
  await cache.clear(company);
  expect(store.values.size).toBe(0);
});

test("an index that cannot be read is a failure and is kept", async () => {
  const store = memoryStorage();
  store.values.set(`yoyos_payment_methods_${company}`, "{");
  await expect(createPaymentMethodsCache(store.storage).clear(company)).rejects.toThrow();
  expect(store.values.size).toBe(1);
});
