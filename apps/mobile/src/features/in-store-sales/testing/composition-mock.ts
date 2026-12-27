// `composition.ts` for screen tests: a real kept-charge store over memory, a server to program and a shop with nothing to sell.
import { createKeptChargeStore } from "../infrastructure/kept-charge-store";
import { memoryStorage } from "./memory-storage";
import { catalogPart, mockId } from "./sale-fixtures";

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

export const saleApi = {
  catalog: async () => catalogPart([]),
  methods: async () => ({ success: true, data: [] }),
  options: async () => ({ success: true, data: { people: [], voucherOptions: "all" } }),
  stock: async () => ({ success: true, data: [] }),
};

/** `cash-register/ui-composition` for the suites that sell with the register open. */
export const cashRegister = {
  readRegister: async () => ({ success: true, data: { status: "open", shift: { id: "shift" } } }),
  OpenRegisterForm: () => null,
};
