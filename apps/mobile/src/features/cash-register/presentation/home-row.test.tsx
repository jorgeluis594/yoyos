import { render, screen } from "@testing-library/react-native";
import i18n from "@mobile/i18n";
import { sellerPermissions, warehouseKeeperPermissions } from "@mobile/features/users/application/permissions.fixture";
import { CashRegisterHomeRow } from "./home-row";

let mockAccess: { permissions: readonly string[]; features: readonly string[] };
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", ...mockAccess } }) }));

beforeEach(async () => { await i18n.changeLanguage("es"); });

test("home shows the row of the register with the feature and the permission", async () => {
  mockAccess = { permissions: sellerPermissions, features: ["in_store_sales"] };
  const view = await render(<CashRegisterHomeRow />);
  expect(screen.getByRole("button", { name: /Caja/ })).toBeTruthy();
  mockAccess = { permissions: sellerPermissions, features: [] };
  await view.rerender(<CashRegisterHomeRow />);
  expect(screen.queryByText("Caja")).toBeNull();
  mockAccess = { permissions: warehouseKeeperPermissions, features: ["in_store_sales"] };
  await view.rerender(<CashRegisterHomeRow />);
  expect(screen.queryByText("Caja")).toBeNull();
});
