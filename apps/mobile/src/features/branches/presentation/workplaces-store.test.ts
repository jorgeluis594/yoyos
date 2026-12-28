import { err, ok } from "@shared/functional";
import { createWorkplacesStore } from "./workplaces-store";

const places = { enabled: true, branches: [], warehouses: [] };
const offline = err({ code: "NETWORK_ERROR" as const, message: "offline" });

test("every screen shares one read, and another account never sees it", async () => {
  const read = jest.fn(async () => ok(places));
  const store = createWorkplacesStore(read);
  await Promise.all([store.refresh("kira:rosa"), store.refresh("kira:rosa")]);
  expect(read).toHaveBeenCalledTimes(1);
  expect(store.snapshot("kira:rosa")).toEqual({ status: "ready", workplaces: places });
  expect(store.snapshot("moda:ana")).toEqual({ status: "loading" });
});

test("a failed first read can be retried, and a failed refresh keeps what was read", async () => {
  const read = jest.fn().mockResolvedValueOnce(offline).mockResolvedValueOnce(ok(places)).mockResolvedValue(offline);
  const store = createWorkplacesStore(read);
  await store.refresh("kira:rosa");
  expect(store.snapshot("kira:rosa")).toEqual({ status: "failed" });
  await store.refresh("kira:rosa");
  await store.refresh("kira:rosa");
  expect(store.snapshot("kira:rosa")).toEqual({ status: "ready", workplaces: places });
});

test("a read that rejects counts as failed and can be retried", async () => {
  const read = jest.fn().mockRejectedValueOnce(new Error("broken")).mockResolvedValue(ok(places));
  const store = createWorkplacesStore(read);
  await store.refresh("kira:rosa");
  expect(store.snapshot("kira:rosa")).toEqual({ status: "failed" });
  await store.refresh("kira:rosa");
  expect(store.snapshot("kira:rosa")).toEqual({ status: "ready", workplaces: places });
});

test("a new session reads again, also for the same account, and drops the answer on its way", async () => {
  let answerOld: (value: unknown) => void = () => {};
  const read = jest.fn().mockResolvedValueOnce(ok(places)).mockImplementationOnce(() => new Promise((resolve) => { answerOld = resolve; }))
    .mockResolvedValue(ok({ ...places, enabled: false }));
  const store = createWorkplacesStore(read);
  await store.refresh("kira:rosa");
  const pending = store.refresh("kira:rosa");
  store.clear();
  expect(store.snapshot("kira:rosa")).toEqual({ status: "loading" });
  answerOld(ok(places));
  await pending;
  expect(store.snapshot("kira:rosa")).toEqual({ status: "loading" });
  await store.refresh("kira:rosa");
  expect(store.snapshot("kira:rosa")).toEqual({ status: "ready", workplaces: { ...places, enabled: false } });
});

test("a failed fresh read of the places is a failure even when an older answer is on screen", async () => {
  const read = jest.fn().mockResolvedValueOnce(ok(places)).mockResolvedValue(offline);
  const store = createWorkplacesStore(read);
  await store.refresh("kira:rosa");
  expect(await store.readNow("kira:rosa")).toEqual(offline);
  expect(store.snapshot("kira:rosa")).toEqual({ status: "ready", workplaces: places });
});
