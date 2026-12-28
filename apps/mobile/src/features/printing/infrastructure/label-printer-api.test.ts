import { err, ok } from "@shared/functional";
import { createLabelPrinterApi } from "./label-printer-api";

const printer = { adapter: "tspl" as const, model: null, connection: { kind: "network" as const, address: "192.168.1.50" as never } };

test("reads and saves through the contract, naming the branch", async () => {
  const request = jest.fn(async (_path: string, _init?: RequestInit) => ok({ branch: null, printer }));
  const api = createLabelPrinterApi(request);
  expect(await api.read(null)).toEqual(ok({ branch: null, printer }));
  await api.read("b1");
  await api.save("b1", printer);
  expect(request.mock.calls.map(([path, init]) => [path, init?.method])).toEqual([
    ["/api/label-printer", undefined], ["/api/label-printer?branchId=b1", undefined], ["/api/label-printer", "PUT"],
  ]);
});

test("answers core's own code, and refuses an answer outside the contract", async () => {
  const refused = err({ code: "API_ERROR" as const, message: "no", http: { status: 409, body: { code: "BRANCH_NOT_ALLOWED" } } });
  expect(await createLabelPrinterApi(async () => refused).read("b1")).toMatchObject({ error: { code: "BRANCH_NOT_ALLOWED" } });
  const publicAddress = { branch: null, printer: { ...printer, connection: { kind: "network", address: "8.8.8.8" } } };
  expect(await createLabelPrinterApi(async () => ok(publicAddress)).read(null)).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
});
