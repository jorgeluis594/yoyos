import { err, ok } from "@shared/functional";
import { createCustomerApi } from "@mobile/features/customers/infrastructure/customer-api";

const carla = { id: "00000000-0000-4000-8000-000000000011", name: "Carla", phone: "+51977909427", document: null, lastBilling: null };

test("search posts the text in the body with the abort signal and parses the response", async () => {
  const calls: { path: string; init?: RequestInit }[] = [];
  const api = createCustomerApi(async (path, init) => { calls.push({ path, init }); return ok({ customers: [carla], truncated: false, hasCustomers: true }); });
  const controller = new AbortController();
  expect(await api.search("4567", controller.signal)).toMatchObject({ success: true, data: { customers: [{ name: "Carla" }] } });
  expect(calls[0].path).toBe("/api/customers/search");
  expect(calls[0].init).toMatchObject({ method: "POST", body: JSON.stringify({ q: "4567" }), signal: controller.signal });
});

test("an invalid text, a failed request and an unexpected response are errors", async () => {
  const api = createCustomerApi(async () => err({ code: "NETWORK_ERROR", message: "Offline" }));
  expect(await api.search("4!")).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(await api.search("4567")).toMatchObject({ success: false, error: { code: "REQUEST_FAILED" } });
  expect(await createCustomerApi(async () => ok({ nope: true })).conflicts({ phone: "+51977909427" })).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
});

test("an aborted request reports ABORTED", async () => {
  const controller = new AbortController();
  const api = createCustomerApi(async () => { controller.abort(); return err({ code: "OPERATION_CANCELLED", message: "x" }); });
  expect(await api.search("4567", controller.signal)).toMatchObject({ success: false, error: { code: "ABORTED" } });
});

test("conflicts posts the phone and the document", async () => {
  let body = "";
  const api = createCustomerApi(async (_path, init) => { body = String(init?.body); return ok({ byPhone: { id: carla.id, name: "Carla" }, byDocument: null }); });
  expect(await api.conflicts({ phone: "+51977909427", document: { type: "national_id", number: "45678912" } })).toMatchObject({ success: true, data: { byPhone: { name: "Carla" } } });
  expect(JSON.parse(body)).toEqual({ phone: "+51977909427", document: { type: "national_id", number: "45678912" } });
});
