import { err, ok } from "@shared/functional";
import { createWalletPaymentApi } from "../infrastructure/wallet-payment-api";
import { releaseReaderOnSignOut } from "./reconcile-reader-account";
import type { WalletNotificationRules } from "../domain/read-payment";
import { createDeliveryRunner, deliverReadPayments, type DeliverDependencies } from "./deliver-read-payments";
import { createFakeNativeReader, createFakeSender, createFakeStateStore, failWith, ownerKey } from "./fakes";
import type { QueuedCapture } from "./ports";
import { createReaderTask } from "../presentation/headless-task";

const now = new Date("2026-12-07T10:00:00Z");
const rules: WalletNotificationRules = {
  packages: ["pkg"],
  parse: (notification) =>
    notification.text.startsWith("pay")
      ? ok({ id: notification.id, provider: "yape", amount: { amount: 25, currency: "PEN" }, senderName: "Juan", code: "482", occurredAt: new Date(notification.postedAt) })
      : ok(null),
};
const capture = (id: string, changes: Partial<QueuedCapture> = {}): QueuedCapture => ({
  id, packageName: "pkg", title: "Yape", text: "pay", postedAt: now.getTime() - 60_000, status: "pending", ...changes,
});

function setup(initial: QueuedCapture[] = [capture("a")]) {
  const native = createFakeNativeReader();
  native.state.queue = initial;
  const sender = createFakeSender();
  const state = createFakeStateStore();
  state.state.countries.set(ownerKey, "PE");
  const dependencies: DeliverDependencies = {
    native: native.reader,
    send: sender.send,
    store: state.store,
    rulesFor: () => rules,
    now: () => now,
    release: jest.fn(async () => undefined),
  };
  return { native, sender, state, dependencies, run: () => deliverReadPayments(dependencies) };
}

test("removes a payment once core answers created and records the time of the answer", async () => {
  const { native, sender, state, run } = setup();
  await run();
  expect(sender.sent).toHaveLength(1);
  expect(sender.sent[0]).toMatchObject({ id: "a", provider: "yape", code: "482" });
  expect(native.state.queue).toEqual([]);
  expect(state.state.lastReceived.get(ownerKey)).toEqual({ at: new Date("2026-12-07T10:00:05Z"), provider: "yape" });
});

test("removes an expired or duplicate payment without moving the last received time on expiry", async () => {
  const { native, sender, state, run } = setup([capture("a"), capture("b")]);
  let call = 0;
  sender.state.script = async () => ok(call++ === 0 ? { status: "expired" as const, receivedAt: new Date("2026-12-07T10:00:06Z") } : { status: "duplicate" as const, receivedAt: new Date("2026-12-07T10:00:07Z") });
  await run();
  expect(native.state.queue).toEqual([]);
  expect(state.state.lastReceived.get(ownerKey)?.at).toEqual(new Date("2026-12-07T10:00:07Z"));
});

test("keeps payments pending without connection and sends them when it returns", async () => {
  const { native, sender, run } = setup([capture("a"), capture("b")]);
  sender.state.script = failWith("no_connection");
  await run();
  expect(sender.sent).toHaveLength(1);
  expect(native.state.queue.map((entry) => entry.status)).toEqual(["pending", "pending"]);
  sender.state.script = createFakeSender().state.script;
  await run();
  expect(native.state.queue).toEqual([]);
  expect(sender.sent.map((payment) => payment.id)).toEqual(["a", "a", "b"]);
});

test("keeps payments when the session expired and sends them after the same account signs in", async () => {
  const { native, sender, run } = setup();
  sender.state.script = failWith("no_session");
  await run();
  expect(native.state.queue).toHaveLength(1);
  expect(native.state.queue[0]?.status).toBe("pending");
  sender.state.script = createFakeSender().state.script;
  await run();
  expect(native.state.queue).toEqual([]);
});

test("drops payments read more than one hour ago without sending", async () => {
  const { native, sender, run } = setup([capture("old", { postedAt: now.getTime() - 3_700_000 }), capture("a")]);
  await run();
  expect(sender.sent.map((payment) => payment.id)).toEqual(["a"]);
  expect(native.state.queue).toEqual([]);
});

test("marks a payment refused when core answers 422 and resends it on retry", async () => {
  const { native, sender, run } = setup([capture("a"), capture("b")]);
  sender.state.script = async (payment) => (payment.id === "a" ? failWith("refused")() : ok({ status: "created" as const, receivedAt: now }));
  await run();
  expect(native.state.queue.map((entry) => [entry.id, entry.status])).toEqual([["a", "refused"]]);
  await run();
  expect(sender.sent.map((payment) => payment.id)).toEqual(["a", "b"]);
  await native.reader.resetFailed();
  sender.state.script = createFakeSender().state.script;
  await run();
  expect(sender.sent.map((payment) => payment.id)).toEqual(["a", "b", "a"]);
  expect(native.state.queue).toEqual([]);
});

test("marks a payment failed and retries it at the next trigger when core answers 503", async () => {
  const { native, sender, run } = setup([capture("a"), capture("b")]);
  sender.state.script = failWith("retryable");
  await run();
  expect(sender.sent).toHaveLength(1);
  expect(native.state.queue.map((entry) => [entry.id, entry.status])).toEqual([["a", "failed_retryable"], ["b", "pending"]]);
  sender.state.script = createFakeSender().state.script;
  await run();
  expect(native.state.queue).toEqual([]);
  expect(sender.sent.map((payment) => payment.id)).toEqual(["a", "a", "b"]);
});

test("a capture with the app in the foreground is sent at once by the task", async () => {
  const { native, sender, dependencies } = setup([]);
  const task = createReaderTask(createDeliveryRunner(dependencies).requestDrain);
  native.state.queue = [capture("a")];
  await task();
  expect(sender.sent.map((payment) => payment.id)).toEqual(["a"]);
  expect(native.state.queue).toEqual([]);
});

test("a send without answer after 10 seconds is marked failed and retryable", async () => {
  jest.useFakeTimers();
  try {
    const { native, sender, run } = setup();
    let aborted = false;
    sender.state.script = (_payment, signal) => new Promise(() => { signal.addEventListener("abort", () => { aborted = true; }); });
    const pending = run();
    await jest.advanceTimersByTimeAsync(10_000);
    await pending;
    expect(aborted).toBe(true);
    expect(native.state.queue.map((entry) => entry.status)).toEqual(["failed_retryable"]);
  } finally {
    jest.useRealTimers();
  }
});

test("removes non-payment notifications without sending them", async () => {
  const { native, sender, run } = setup([capture("promo", { text: "promo" }), capture("a")]);
  await run();
  expect(sender.sent.map((payment) => payment.id)).toEqual(["a"]);
  expect(native.state.queue).toEqual([]);
});

test("removes a notification that matches a wallet text but cannot be read as a payment", async () => {
  const { native, sender, dependencies } = setup([capture("bad")]);
  const failing = { ...rules, parse: () => ({ success: false as const, error: { code: "INVALID_AMOUNT" as const, message: "bad" } }) };
  await deliverReadPayments({ ...dependencies, rulesFor: () => failing });
  expect(sender.sent).toEqual([]);
  expect(native.state.queue).toEqual([]);
});

test("sends nothing while the reader is off", async () => {
  const { native, sender, run } = setup();
  await native.reader.configure({ enabled: false, ownerKey, packages: [], maxAgeMs: 3_600_000 });
  await run();
  expect(sender.sent).toEqual([]);
});

test("never runs two drains at once", async () => {
  const { native, sender, dependencies } = setup();
  let release: () => void = () => {};
  let concurrent = 0;
  let maxConcurrent = 0;
  sender.state.script = async () => {
    concurrent++;
    maxConcurrent = Math.max(maxConcurrent, concurrent);
    await new Promise<void>((resolve) => { release = resolve; });
    concurrent--;
    return ok({ status: "created" as const, receivedAt: now });
  };
  const runner = createDeliveryRunner(dependencies);
  const first = runner.requestDrain();
  const second = runner.requestDrain();
  const third = runner.requestDrain();
  await new Promise((resolve) => setImmediate(resolve));
  native.state.queue = [capture("b")];
  release();
  await new Promise((resolve) => setImmediate(resolve));
  release();
  await Promise.all([first, second, third]);
  expect(maxConcurrent).toBe(1);
  // A request that arrived while running reruns once, not once per request.
  expect(sender.sent.map((payment) => payment.id)).toEqual(["a", "b"]);
});

test("stops sending when the reader is turned off during the drain and does not record a last received time", async () => {
  const { native, sender, state, run } = setup([capture("a"), capture("b")]);
  sender.state.script = async () => {
    await native.reader.configure({ enabled: false, ownerKey, packages: [], maxAgeMs: 3_600_000 });
    return ok({ status: "created" as const, receivedAt: now });
  };
  await run();
  expect(sender.sent.map((payment) => payment.id)).toEqual(["a"]);
  expect(state.state.lastReceived.size).toBe(0);
});

test("a request made right as a drain ends still gets its own drain", async () => {
  const { native, sender, dependencies } = setup([capture("a")]);
  const runner = createDeliveryRunner(dependencies);
  const first = runner.requestDrain();
  // The microtask queue runs the first drain to its end; a request made on the settled promise's tick must not be lost.
  void first.then(() => { native.state.queue = [capture("late")]; });
  await first;
  await runner.requestDrain();
  expect(sender.sent.map((payment) => payment.id)).toEqual(["a", "late"]);
});

test("a refused read payment turns the reader off from the headless task", async () => {
  const { native, state, dependencies } = setup([capture("00000000-0000-4000-8000-000000000001"), capture("00000000-0000-4000-8000-000000000002")]);
  const request = jest.fn(async () => err({ code: "PERMISSION_DENIED" as const, message: "Refused", http: { status: 403, body: {} } }));
  const release = () => releaseReaderOnSignOut({ native: native.reader, store: state.store, drain: async () => undefined });
  const runner = createDeliveryRunner({ ...dependencies, send: createWalletPaymentApi(request), release });
  await createReaderTask(runner.requestDrain)();
  expect(request).toHaveBeenCalledTimes(1);
  expect(native.state.configuration).toMatchObject({ enabled: false, ownerKey: "none" });
  expect(native.state.queue).toEqual([]);
});
