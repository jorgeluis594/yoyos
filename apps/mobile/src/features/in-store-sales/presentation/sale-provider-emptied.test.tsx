import { act, render, waitFor } from "@testing-library/react-native";
import { InStoreSaleProvider, useInStoreSale, type InStoreSale } from "./sale-provider";
import { bag, poloBlackM } from "../testing/sale-fixtures";
import "@mobile/i18n";

jest.mock("expo-router", () => ({}));
jest.mock("@mobile/composition/branches", () => jest.requireActual("@mobile/features/branches/testing/places-mock").branchesComposition);
jest.mock("@mobile/features/branches/presentation/use-workplaces", () => jest.requireActual("@mobile/features/branches/testing/places-mock"));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: {
  status: "ready", permissions: ["orders.sell"], features: ["in_store_sales"], company: { id: "company", country: "PE" }, user: { id: "seller", name: "Rosa" } } }) }));
jest.mock("../composition", () => ({ saleApi: {
  catalog: async () => jest.requireActual("../testing/sale-fixtures").catalogPart([]),
  methods: async () => ({ success: true, data: [] }),
  options: async () => ({ success: true, data: { people: [], voucherOptions: "all" } }),
  stock: async () => ({ success: true, data: [] }),
} }));

test("a read in flight when the sale is emptied adds nothing to the next one nor touches its charge", async () => {
  const held: { current: InStoreSale | null } = { current: null };
  function Probe() { held.current = useInStoreSale(); return null; }
  render(<InStoreSaleProvider><Probe /></InStoreSaleProvider>);
  await waitFor(() => expect(held.current!.methods.kind).toBe("ready"));
  const sale = () => held.current!;

  let sameSale = () => true;
  act(() => sale().pick(bag));
  act(() => { sameSale = sale().beginRead(); });
  act(() => sale().requestCharge());
  act(() => sale().emptySale());
  expect(sameSale()).toBe(false);
  expect(sale().pending).toBe(0);
  expect(sale().charge).toBe("idle");

  // The next sale charges at once, with only what was put in it.
  act(() => sale().pick(poloBlackM));
  act(() => sale().requestCharge());
  expect(sale().charge).toBe("open");
  expect(sale().lines.map((line) => line.variant.variantId)).toEqual([poloBlackM.variantId]);
});
