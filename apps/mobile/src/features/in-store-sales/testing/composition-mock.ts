// The charge's side of `composition.ts` for screen tests: a real kept-charge store over memory and a server to program.
import { createKeptChargeStore } from "../infrastructure/kept-charge-store";
import { memoryStorage } from "./memory-storage";
import { mockId } from "./sale-fixtures";

export const storage = memoryStorage();
export const keptCharges = createKeptChargeStore(storage);
export const voucherPreference = { read: async () => null, save: async () => {} };
export const server = { isOnline: jest.fn(), send: jest.fn(), readSale: jest.fn(), requestVoucher: jest.fn() };

let ids = 0;
export const newId = () => mockId(1000 + ++ids);
/** Time that passes only when the verification waits. */
let now = 0;
export const chargeDependencies = {
  isOnline: () => server.isOnline(), readKept: keptCharges.read, keep: keptCharges.keep, forget: keptCharges.forget,
  send: (charge: unknown) => server.send(charge), readSale: (orderId: string) => server.readSale(orderId),
  requestVoucher: (...args: unknown[]) => server.requestVoucher(...args),
  clock: () => now, wait: async (ms: number) => { now += ms; },
};

export function resetCharges() {
  storage.values.clear();
  for (const mock of Object.values(server)) mock.mockReset();
  server.isOnline.mockResolvedValue(true);
}
