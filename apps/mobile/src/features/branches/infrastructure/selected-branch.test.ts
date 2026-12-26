import { createSelectedBranchStore } from "./selected-branch";

const branch = "00000000-0000-4000-8000-000000000040";

test("each account keeps its own branch, under a key SecureStore accepts", async () => {
  const values = new Map<string, string>();
  const store = createSelectedBranchStore({ getItemAsync: async (key) => values.get(key) ?? null,
    setItemAsync: async (key, value) => { values.set(key, value); }, deleteItemAsync: async (key) => { values.delete(key); } });
  await store.save("kira:rosa", branch);
  expect(await store.read("kira:rosa")).toBe(branch);
  expect(await store.read("kira:luis")).toBeNull();
  expect(await store.read("moda:rosa")).toBeNull();
  expect([...values.keys()]).toEqual([expect.stringMatching(/^[A-Za-z0-9._-]+$/)]);
  await store.forget("kira:rosa");
  expect(await store.read("kira:rosa")).toBeNull();
});

test("a phone that cannot read or write asks again", async () => {
  const broken = async () => { throw new Error("broken"); };
  const store = createSelectedBranchStore({ getItemAsync: broken, setItemAsync: broken, deleteItemAsync: broken });
  await expect(store.save("kira:rosa", branch)).resolves.toBeUndefined();
  await expect(store.read("kira:rosa")).resolves.toBeNull();
});
