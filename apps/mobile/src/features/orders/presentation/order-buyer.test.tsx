import "@mobile/i18n";
import { render } from "@testing-library/react-native";
import { OrderBuyerName } from "@mobile/features/orders/presentation/order-buyer";

jest.mock("expo-symbols", () => ({ SymbolView: () => null }));

const contact = { phone: "+51987654321", username: "carla.rios" };

test("OrderBuyerName shows the contact number when the buyer data is empty", () => {
  const view = render(<OrderBuyerName buyer={{ contactId: null, name: null, phone: null }} buyerContact={contact} source="whatsapp" />);
  expect(view.getByText("+51 987 654 321")).toBeTruthy();
});

test("OrderBuyerName shows the buyer name first and the username as a last resort", () => {
  const named = render(<OrderBuyerName buyer={{ contactId: null, name: "Carla Ríos", phone: "+51988111222" }} buyerContact={contact} source="whatsapp" />);
  expect(named.getByText("Carla Ríos")).toBeTruthy();
  const user = render(<OrderBuyerName buyer={{ contactId: null, name: null, phone: null }} buyerContact={{ phone: null, username: "carla.rios" }} source="whatsapp" />);
  expect(user.getByText("@carla.rios")).toBeTruthy();
});

test("OrderBuyerName shows only the WhatsApp mark when there is nothing to show", () => {
  const view = render(<OrderBuyerName buyer={{ contactId: null, name: null, phone: null }} buyerContact={null} source="whatsapp" />);
  expect(view.getByLabelText("WhatsApp")).toBeTruthy();
  expect(view.toJSON()).not.toBeNull();
  expect(view.queryByText(/\S/)).toBeNull();
});

test("OrderBuyerName says Público general for an order without buyer", () => {
  const view = render(<OrderBuyerName buyer={null} buyerContact={null} source="manual" />);
  expect(view.getByText("Público general")).toBeTruthy();
});
