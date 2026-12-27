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

test.each([
  ["is cut and answers late", (signal: AbortSignal) => new Promise<never>((_resolve, reject) => { signal.addEventListener("abort", () => reject(new Error("aborted"))); })],
  // Renewing the session does not take the signal.
  ["never answers", () => new Promise<never>(() => undefined)],
])("past the limit a preparation that %s is a lost connection", async (_case, download) => {
  jest.useFakeTimers();
  const asked = jest.fn((_orderId: string, _language: string, signal: AbortSignal) => download(signal));
  const pending = createPrepareTicket({ download: asked })("order", "es", new AbortController().signal);
  await jest.advanceTimersByTimeAsync(15_000);
  expect(await pending).toMatchObject({ success: false, error: { code: "NO_CONNECTION" } });
  expect(asked.mock.calls[0][2].aborted).toBe(true);
  jest.useRealTimers();
});
