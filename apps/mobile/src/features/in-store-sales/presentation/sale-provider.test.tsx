import { act, render, waitFor } from "@testing-library/react-native";
import { InStoreSaleProvider, useInStoreSale, type InStoreSale } from "./sale-provider";
import { bag, poloBlackM, soldOutBag } from "../testing/sale-fixtures";
import "@mobile/i18n";

jest.mock("expo-router", () => ({}));
jest.mock("@mobile/composition/branches", () => jest.requireActual("@mobile/features/branches/testing/places-mock").branchesComposition);
jest.mock("@mobile/features/branches/presentation/use-workplaces", () => jest.requireActual("@mobile/features/branches/testing/places-mock"));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: {
  status: "ready", permissions: ["orders.sell"], features: ["in_store_sales"], company: { id: "company", country: "PE" }, user: { id: "seller", name: "Rosa" } } }) }));
jest.mock("@mobile/features/cash-register/ui-composition", () => ({ readRegister: async () => ({ success: true, data: { status: "open", shift: { id: "shift" } } }) }));
jest.mock("expo-secure-store", () => ({}));
jest.mock("../composition", () => ({ ...jest.requireActual("../testing/composition-mock"), saleApi: {
  catalog: async () => jest.requireActual("../testing/sale-fixtures").catalogPart([]),
  methods: async () => ({ success: true, data: [] }),
  options: async () => ({ success: true, data: { people: [], voucherOptions: "all" } }),
  stock: async () => ({ success: true, data: [] }),
} }));

async function renderSale() {
  const held: { current: InStoreSale | null } = { current: null };
  function Probe() { held.current = useInStoreSale(); return null; }
  render(<InStoreSaleProvider><Probe /></InStoreSaleProvider>);
  await waitFor(() => expect(held.current!.methods.kind).toBe("ready"));
  return { sale: () => held.current! };
}

test("a pending read holds the charge until it is resolved", async () => {
  const { sale } = await renderSale();
  act(() => sale().pick(bag));
  act(() => sale().beginRead());
  act(() => sale().requestCharge());
  expect(sale().charge).toBe("waiting");
  act(() => { sale().addRead(poloBlackM); sale().endRead(); });
  expect(sale().charge).toBe("open");
  expect(sale().total.amount).toBe(94);
});

test("a read that added nothing cancels the waiting charge", async () => {
  const { sale } = await renderSale();
  act(() => sale().pick(bag));
  act(() => { sale().beginRead(); sale().beginRead(); });
  act(() => sale().requestCharge());
  act(() => sale().endRead("No existe un producto con el código 75."));
  act(() => { sale().addRead(poloBlackM); sale().endRead(); });
  expect(sale().charge).toBe("idle");
  expect(sale().notices).toEqual(["No existe un producto con el código 75."]);
});

test("a read never changes a total already shown in the charge", async () => {
  const { sale } = await renderSale();
  act(() => sale().pick(bag));
  act(() => sale().requestCharge());
  expect(sale().charge).toBe("open");
  let outcome = "";
  act(() => { outcome = sale().addRead(poloBlackM); });
  expect(outcome).toBe("charging");
  expect(sale().total.amount).toBe(49);
});

test("a sold-out read and a full line add nothing", async () => {
  const { sale } = await renderSale();
  act(() => { expect(sale().addRead(soldOutBag)).toBe("sold_out"); });
  act(() => sale().pick(bag));
  act(() => sale().dispatch({ type: "quantity", variantId: bag.variantId, quantity: 9999 }));
  act(() => sale().pick(bag));
  expect(sale().notices).toEqual(["No se agregó Bolso tote: ya tiene el máximo de 9999 unidades."]);
});
