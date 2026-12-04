import { err, ok } from "@shared/functional";
import { resolveUnknown, runDispatchBatch, type DispatchPrintEntry, type PrinterReservation } from "@mobile/features/orders/application/dispatch-print-batch";
import type { DispatchLabel } from "@shared/dispatch-label/types";

const label = { orderNumber: 1001 } as unknown as DispatchLabel;
const entry = (orderId: string, state: DispatchPrintEntry["state"] = { status: "pending" }): DispatchPrintEntry => ({ orderId, label, state });
const execution = { isSessionCurrent: () => true, onStage: () => undefined };
const receipt = { confirmation: "sdk" as const };

function run(entries: DispatchPrintEntry[], printDocument: (request: { copies: number; format: unknown; render: (profile: never) => unknown }) => unknown, shouldStop = () => false) {
  const reserve: PrinterReservation = async (work) => ok(await work({ printDocument } as never));
  const render = jest.fn(async () => err({ code: "RENDER_FAILED" as const, message: "x" }));
  const onChange = jest.fn();
  const result = runDispatchBatch({ entries, reserve, render, execution, shouldStop, onChange });
  return { result, render, onChange };
}

test("each label is reported as sending and then confirmed, sent one copy in the dispatch label format", async () => {
  const requests: { copies: number; format: unknown }[] = [];
  const { result, onChange } = run([entry("a"), entry("b")], async (request) => { requests.push(request); return ok({ status: "completed", printer: {}, receipt }); });
  expect((await result).end).toBe("completed");
  expect(onChange.mock.calls.map(([list]) => list.map((e: DispatchPrintEntry) => e.state.status))).toEqual([
    ["sending", "pending"], ["confirmed", "pending"], ["confirmed", "sending"], ["confirmed", "confirmed"],
  ]);
  expect(requests).toEqual([{ copies: 1, format: { widthMm: 62, heightMm: 100 }, render: expect.any(Function) }, { copies: 1, format: { widthMm: 62, heightMm: 100 }, render: expect.any(Function) }]);
});

test("the label is rendered from the entry's saved label", async () => {
  const { result, render } = run([entry("a")], async (request) => { await request.render({ widthPx: 1 } as never); return ok({ status: "completed", printer: {}, receipt }); });
  await result;
  expect(render).toHaveBeenCalledWith(label, { widthPx: 1 });
});

test("confirmed labels are skipped and the stop check happens only before labels that still need printing", async () => {
  const printed: string[] = [];
  let checks = 0;
  const { result } = run([entry("a", { status: "confirmed", receipt }), entry("b", { status: "confirmed-by-user" }), entry("c")],
    async () => { printed.push("sent"); return ok({ status: "completed", printer: {}, receipt }); }, () => { checks++; return false; });
  expect((await result).end).toBe("completed");
  expect(printed).toEqual(["sent"]);
  expect(checks).toBe(1);
});

test("stopping before the first label sends nothing and leaves it pending", async () => {
  const send = jest.fn();
  const { result } = run([entry("a")], send, () => true);
  expect(await result).toMatchObject({ end: "stopped", entries: [{ state: { status: "pending" } }] });
  expect(send).not.toHaveBeenCalled();
});

test("a print that throws leaves the label uncertain and fails the batch without sending the rest", async () => {
  const send = jest.fn(async () => { throw new Error("native crash"); });
  const { result } = run([entry("a"), entry("b")], send);
  expect(await result).toEqual({ end: "failed", entries: [
    entry("a", { status: "unknown", error: { code: "COMMUNICATION_FAILED", message: "Printing failed unexpectedly", outcome: "unknown" } }), entry("b"),
  ] });
  expect(send).toHaveBeenCalledTimes(1);
});

test("a failure known to be not sent is recorded as not-sent and an uncertain one as unknown", async () => {
  const notSent = { code: "COVER_OPEN" as const, message: "open", outcome: "not-sent" as const };
  const unknown = { code: "COMMUNICATION_FAILED" as const, message: "lost", outcome: "unknown" as const };
  expect(await run([entry("a")], async () => err(notSent)).result).toEqual({ end: "failed", entries: [entry("a", { status: "not-sent", error: notSent })] });
  expect(await run([entry("a")], async () => err(unknown)).result).toEqual({ end: "failed", entries: [entry("a", { status: "unknown", error: unknown })] });
});

test("a batch that needs review sends nothing and reports no changes", async () => {
  const unknown = { code: "COMMUNICATION_FAILED" as const, message: "lost", outcome: "unknown" as const };
  const send = jest.fn();
  const { result, onChange } = run([entry("a", { status: "unknown", error: unknown }), entry("b")], send);
  expect((await result).end).toBe("needs-review");
  expect(send).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
});

test("the user's decision only changes the matching uncertain label", () => {
  const unknown = { code: "COMMUNICATION_FAILED" as const, message: "lost", outcome: "unknown" as const };
  const list = [entry("a", { status: "unknown", error: unknown }), entry("b", { status: "unknown", error: unknown }), entry("c", { status: "not-sent", error: { code: "COVER_OPEN", message: "x", outcome: "not-sent" } })];
  expect(resolveUnknown(list, "a", true).map((e) => e.state.status)).toEqual(["confirmed-by-user", "unknown", "not-sent"]);
  expect(resolveUnknown(list, "c", true).map((e) => e.state.status)).toEqual(["unknown", "unknown", "not-sent"]);
  expect(resolveUnknown(list, "b", false).map((e) => e.state.status)).toEqual(["unknown", "pending", "not-sent"]);
});

test("a printer that is busy ends the batch as busy and leaves the labels as they were", async () => {
  const reserve: PrinterReservation = async () => err({ code: "PRINTER_BUSY", message: "busy", outcome: "not-sent" });
  const entries = [entry("a")];
  expect(await runDispatchBatch({ entries, reserve, render: jest.fn(), execution, shouldStop: () => false, onChange: jest.fn() })).toEqual({ end: "busy", entries });
});
