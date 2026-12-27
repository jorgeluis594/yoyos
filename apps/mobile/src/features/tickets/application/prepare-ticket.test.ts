import { ok } from "@shared/functional";
import { createPrepareTicket } from "@mobile/features/tickets/application/prepare-ticket";

const file = { fileName: "ticket-1042.pdf", pdf: "JVBERg==" };

test("a ticket is downloaded in the asked language", async () => {
  const download = jest.fn(async () => ok(file));
  expect(await createPrepareTicket({ download })("order", "pt", new AbortController().signal)).toEqual(ok(file));
  expect(download).toHaveBeenCalledWith("order", "pt", expect.anything());
});

test("a cancelled ticket opens nothing", async () => {
  const controller = new AbortController();
  // The answer arrives although the preparation was cancelled.
  const prepare = createPrepareTicket({ download: async () => { controller.abort(); return ok(file); } });
  expect(await prepare("order", "es", controller.signal)).toMatchObject({ success: false, error: { code: "CANCELLED" } });
});

test("a download without answer is cut", async () => {
  jest.useFakeTimers();
  let cut = false;
  const prepare = createPrepareTicket({ download: (_orderId, _language, signal) => new Promise((resolve) => {
    signal.addEventListener("abort", () => { cut = true; resolve(ok(file)); });
  }) });
  const pending = prepare("order", "es", new AbortController().signal);
  await jest.advanceTimersByTimeAsync(15_000);
  await pending;
  expect(cut).toBe(true);
  jest.useRealTimers();
});
