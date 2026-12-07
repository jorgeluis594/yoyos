import { readerIntent } from "../domain/reader-owner";
import { disableReader } from "./disable-reader";
import { enableReader } from "./enable-reader";
import { createFakeNativeReader, createFakeStateStore, ownerKey } from "./fakes";

const rules = { packages: ["com.wallet.yape", "com.bank.plin"], parse: () => ({ success: true as const, data: null }) };

test("configures the native reader with the country packages and the account key", async () => {
  const native = createFakeNativeReader({ enabled: false, ownerKey: null, packages: [] });
  const { store, state } = createFakeStateStore();
  const result = await enableReader({ native: native.reader, store }, { ownerKey, country: "PE", rules });
  expect(result.success).toBe(true);
  expect(native.state.configuration).toEqual({ enabled: true, ownerKey, packages: rules.packages, maxAgeMs: 3_600_000 });
  expect(state.countries.get(ownerKey)).toBe("PE");
  expect(readerIntent(native.state.configuration, ownerKey)).toBe("on");
});

test("turning the reader off clears the queue and the stored state but remembers the choice", async () => {
  const native = createFakeNativeReader();
  native.state.queue = [{ id: "a", packageName: "p", title: "", text: "", postedAt: 1, status: "pending" }];
  const { store, state } = createFakeStateStore();
  state.lastReceived.set(ownerKey, { at: new Date(), provider: "yape" });
  await disableReader({ native: native.reader, store }, ownerKey);
  expect(native.state.queue).toEqual([]);
  expect(state.lastReceived.size).toBe(0);
  expect(native.state.configuration.enabled).toBe(false);
  expect(readerIntent(native.state.configuration, ownerKey)).toBe("turned_off");
});

test("fails without turning the reader on when the country could not be saved", async () => {
  const native = createFakeNativeReader({ enabled: false, ownerKey: null, packages: [] });
  const { store } = createFakeStateStore();
  const result = await enableReader({ native: native.reader, store: { ...store, writeCountry: async () => false } }, { ownerKey, country: "PE", rules });
  expect(result).toMatchObject({ success: false, error: { code: "STATE_NOT_SAVED" } });
  expect(native.state.configuration.enabled).toBe(false);
});
