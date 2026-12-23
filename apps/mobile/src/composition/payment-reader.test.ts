import { Platform } from "react-native";
import { sellerPermissions } from "@mobile/features/users/application/permissions.fixture";
import type { ReadyAccess } from "@mobile/features/users/application/user-access";

const mockReader = { releaseOnSignOut: jest.fn(async () => undefined), reconcileOnSignIn: jest.fn(async () => undefined) };
jest.mock("expo-secure-store", () => ({}));
jest.mock("./auth", () => ({ request: jest.fn() }));
jest.mock("@mobile/features/payment-reader/composition", () => ({ createPaymentReader: () => mockReader }));

test("losing the permission turns the reader off and clears its queue", async () => {
  Platform.OS = "android";
  jest.requireActual("./payment-reader");
  const { readerAccountHooks } = jest.requireActual<typeof import("./reader-account-hooks")>("./reader-account-hooks");
  const access: ReadyAccess = { status: "ready", user: { id: "u", name: "Ana", companyId: "c" }, company: { id: "c", name: "Kira Store", country: "PE" }, permissions: sellerPermissions, features: [] };
  await readerAccountHooks.onSignedIn(access);
  await readerAccountHooks.onAccessLost();
  expect(mockReader.releaseOnSignOut).toHaveBeenCalledTimes(2);
  expect(mockReader.reconcileOnSignIn).not.toHaveBeenCalled();
});
