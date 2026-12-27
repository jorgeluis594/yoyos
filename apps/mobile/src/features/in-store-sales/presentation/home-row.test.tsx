import { act, fireEvent, render } from "@testing-library/react-native";
import { keptCharges, resetCharges } from "../testing/composition-mock";
import { keptChargeOf } from "../testing/charge-fixtures";
import { InStoreSaleHomeRow } from "./home-row";
import "@mobile/i18n";

let mockAccess = { permissions: ["orders.sell"], features: ["in_store_sales"] };
const mockPush = jest.fn();
jest.mock("../kept-charge-composition", () => jest.requireActual("../testing/composition-mock"));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", company: { id: "company" }, user: { id: "seller" }, ...mockAccess } }) }));

test("home shows the row of the sale with the feature and the permission", () => {
  const view = render(<InStoreSaleHomeRow />);
  fireEvent.press(view.getByText("Venta en tienda"));
  expect(mockPush).toHaveBeenCalledWith("/in-store-sale");
  for (const access of [{ permissions: ["orders.sell"], features: [] }, { permissions: ["products.view"], features: ["in_store_sales"] }]) {
    mockAccess = access;
    view.rerender(<InStoreSaleHomeRow />);
    expect(view.queryByText("Venta en tienda")).toBeNull();
  }
});

test("home says there is a charge to review while the phone keeps one of this account", async () => {
  resetCharges();
  mockAccess = { permissions: ["orders.sell"], features: ["in_store_sales"] };
  const access = { companyId: "company", personId: "seller" };
  await keptCharges.keep(access, keptChargeOf());
  const view = render(<InStoreSaleHomeRow />);
  expect(await view.findByText("Tienes un cobro por revisar.")).toBeOnTheScreen();
  await act(async () => { await keptCharges.forget(access, keptChargeOf().attempt.orderId); });
  expect(view.queryByText("Tienes un cobro por revisar.")).toBeNull();
});
