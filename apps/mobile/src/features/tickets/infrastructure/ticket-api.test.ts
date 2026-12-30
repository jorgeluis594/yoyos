import { err, ok } from "@shared/functional";
import { createTicketApi } from "@mobile/features/tickets/infrastructure/ticket-api";

const signal = new AbortController().signal;

test("the ticket is asked for the order in the app's language", async () => {
  const request = jest.fn(async () => ok({ fileName: "ticket-1042.pdf", pdf: "JVBERg==" }));
  expect(await createTicketApi(request).download("order-1", "pt", signal)).toEqual(ok({ fileName: "ticket-1042.pdf", pdf: "JVBERg==" }));
  expect(request).toHaveBeenCalledWith("/api/orders/order-1/ticket?language=pt", { signal });
});

test.each([
  [{ code: "NETWORK_ERROR", message: "Offline" }, "NO_CONNECTION"],
  [{ code: "OPERATION_CANCELLED", message: "Session changed" }, "CANCELLED"],
  [{ code: "API_ERROR", message: "Off", http: { status: 422, body: { code: "INVOICING_UNAVAILABLE", error: "Off" } } }, "INVOICING_UNAVAILABLE"],
  [{ code: "API_ERROR", message: "Failed", http: { status: 500, body: { code: "TICKET_FAILED", error: "Failed" } } }, "FAILED"],
] as const)("a refused or lost ticket keeps its reason: %j", async (error, code) => {
  expect(await createTicketApi(async () => err(error)).download("order-1", "es", signal)).toMatchObject({ success: false, error: { code } });
});
