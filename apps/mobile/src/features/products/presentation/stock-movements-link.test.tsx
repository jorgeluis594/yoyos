import { fireEvent, render, screen } from "@testing-library/react-native";
import i18n from "@mobile/i18n";
import { StockMovementsLink } from "./stock-movements-link";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }) }));

beforeEach(async () => { jest.clearAllMocks(); await i18n.changeLanguage("es"); });

test("Ver movimientos opens the history filtered by the variant", async () => {
  await render(<StockMovementsLink variantId="v-1" />);
  await fireEvent.press(screen.getByRole("link", { name: "Ver movimientos" }));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/products/stock-movements", params: { variantId: "v-1" } });
});
