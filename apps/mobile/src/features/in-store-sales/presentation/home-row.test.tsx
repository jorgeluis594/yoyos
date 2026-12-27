import { fireEvent, render } from "@testing-library/react-native";
import { InStoreSaleHomeRow } from "./home-row";
import "@mobile/i18n";

let mockAccess = { permissions: ["orders.sell"], features: ["in_store_sales"] };
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", ...mockAccess } }) }));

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
