import { createReaderStateStore, eraseReaderState, type SecureValueStorage } from "./reader-state-store";

function memoryStorage(): SecureValueStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItemAsync: async (key) => values.get(key) ?? null,
    setItemAsync: async (key, value) => { values.set(key, value); },
    deleteItemAsync: async (key) => { values.delete(key); },
  };
}
const lastReceived = { at: new Date("2026-12-07T10:00:00Z"), provider: "yape" as const };

test("keeps the last received payment and country per account", async () => {
  const store = createReaderStateStore(memoryStorage());
  await store.writeLastReceived("u1:c1", lastReceived);
  await store.writeCountry("u1:c1", "PE");
  expect(await store.readLastReceived("u1:c1")).toEqual(lastReceived);
  expect(await store.readCountry("u1:c1")).toBe("PE");
  expect(await store.readLastReceived("u2:c2")).toBeNull();
  expect(await store.readCountry("u2:c2")).toBeNull();
});

test("clearing an account removes its state and leaves the others", async () => {
  const store = createReaderStateStore(memoryStorage());
  await store.writeLastReceived("u1:c1", lastReceived);
  await store.writeLastReceived("u2:c2", lastReceived);
  await store.clear("u1:c1");
  expect(await store.readLastReceived("u1:c1")).toBeNull();
  expect(await store.readLastReceived("u2:c2")).toEqual(lastReceived);
});

test("treats unreadable stored values as absent", async () => {
  const storage = memoryStorage();
  const store = createReaderStateStore(storage);
  for (const key of storage.values.keys()) storage.values.set(key, "x");
  storage.values.set("yoyos_payment_reader_last_received_u1_c1", "{not json");
  storage.values.set("yoyos_payment_reader_country_u1_c1", "XX");
  expect(await store.readLastReceived("u1:c1")).toBeNull();
  expect(await store.readCountry("u1:c1")).toBeNull();
});

test("never throws when the secure storage fails", async () => {
  const broken: SecureValueStorage = {
    getItemAsync: async () => { throw new Error("locked"); },
    setItemAsync: async () => { throw new Error("locked"); },
    deleteItemAsync: async () => { throw new Error("locked"); },
  };
  const store = createReaderStateStore(broken);
  await expect(store.writeLastReceived("u1:c1", lastReceived)).resolves.toBeUndefined();
  await expect(store.readLastReceived("u1:c1")).resolves.toBeNull();
  await expect(store.clear("u1:c1")).resolves.toBeUndefined();
});

test("tells when the country could not be saved", async () => {
  const broken: SecureValueStorage = { ...memoryStorage(), setItemAsync: async () => { throw new Error("locked"); } };
  expect(await createReaderStateStore(broken).writeCountry("u1:c1", "PE")).toBe(false);
  expect(await createReaderStateStore(memoryStorage()).writeCountry("u1:c1", "PE")).toBe(true);
});

test("erasing an account's state tries both keys and reports a failure", async () => {
  const deleteItemAsync = jest.fn(async (key: string) => { if (key.includes("last_received")) throw new Error("locked"); });
  await expect(eraseReaderState({ deleteItemAsync }, "u1:c1")).rejects.toThrow();
  expect(deleteItemAsync).toHaveBeenCalledTimes(2);
});
