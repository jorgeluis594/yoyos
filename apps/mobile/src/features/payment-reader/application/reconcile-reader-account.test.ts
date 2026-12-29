import { readerIntent } from "../domain/reader-owner";
import { createFakeNativeReader, createFakeStateStore, ownerKey } from "./fakes";
import { reconcileOnSignIn, releaseReaderOnSignOut } from "./reconcile-reader-account";

const entry = { id: "a", packageName: "p", title: "", text: "", postedAt: 1, status: "pending" as const };

function setup() {
  const native = createFakeNativeReader();
  native.state.queue = [entry];
  const { store, state } = createFakeStateStore();
  state.lastReceived.set(ownerKey, { at: new Date(), provider: "yape" });
  const drain = jest.fn(async () => {});
  return { native, store, state, drain, dependencies: { native: native.reader, store, drain } };
}

test("discards the queue and turns the reader off when another account signs in", async () => {
  const { native, state, drain, dependencies } = setup();
  await reconcileOnSignIn(dependencies, "user-2:company-2");
  expect(native.state.queue).toEqual([]);
  expect(native.state.configuration.enabled).toBe(false);
  expect(readerIntent(native.state.configuration, "user-2:company-2")).toBe("never");
  expect(state.lastReceived.size).toBe(0);
  expect(drain).not.toHaveBeenCalled();
});

test("sends the kept payments when the same account signs in again", async () => {
  const { native, drain, dependencies } = setup();
  await reconcileOnSignIn(dependencies, ownerKey);
  expect(native.state.queue).toHaveLength(1);
  expect(native.state.configuration.enabled).toBe(true);
  expect(drain).toHaveBeenCalledTimes(1);
});

test("does nothing when the reader was never configured", async () => {
  const { native, drain, dependencies } = setup();
  native.state.configuration = { ...native.state.configuration, ownerKey: null, enabled: false };
  await reconcileOnSignIn(dependencies, ownerKey);
  expect(native.state.queue).toHaveLength(1);
  expect(drain).not.toHaveBeenCalled();
});

test("turns the reader off and discards the queue on sign-out", async () => {
  const { native, state, drain, dependencies } = setup();
  await releaseReaderOnSignOut(dependencies);
  expect(native.state.queue).toEqual([]);
  expect(native.state.configuration.enabled).toBe(false);
  expect(readerIntent(native.state.configuration, ownerKey)).toBe("never");
  expect(state.lastReceived.size).toBe(0);
  expect(drain).not.toHaveBeenCalled();
});

test("discards the queue and leaves the reader off when another account's session is restored", async () => {
  const { native, drain, dependencies } = setup();
  await reconcileOnSignIn(dependencies, "user-3:company-3");
  expect(native.state.queue).toEqual([]);
  expect(readerIntent(native.state.configuration, "user-3:company-3")).toBe("never");
  expect(drain).not.toHaveBeenCalled();
});

test("reports a queue that could not be cleared on sign-out", async () => {
  const { dependencies, native } = setup();
  const failing = { ...native.reader, clear: async () => ({ success: false as const, error: { code: "NATIVE_CALL_FAILED" as const, message: "no" } }) };
  expect(await releaseReaderOnSignOut({ ...dependencies, native: failing })).toMatchObject({ success: false, error: { message: "no" } });
});
