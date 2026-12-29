import { Platform } from "react-native";
import { sellerPermissions } from "@mobile/features/users/application/permissions.fixture";
import type { ReadyAccess } from "@mobile/features/users/application/user-access";

const mockReader = { releaseOnSignOut: jest.fn(async () => ({ success: true })), reconcileOnSignIn: jest.fn(async () => undefined) };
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

test("the sign-out hook fails when the reader could not be released, and losing the permission does not", async () => {
  // Bound by the test above, which loads the composition.
  const { readerAccountHooks } = jest.requireActual<typeof import("./reader-account-hooks")>("./reader-account-hooks");
  mockReader.releaseOnSignOut.mockResolvedValue({ success: false, error: { message: "queue not cleared" } } as never);
  await expect(readerAccountHooks.onSignedOut()).rejects.toThrow("queue not cleared");
  await expect(readerAccountHooks.onAccessLost()).resolves.toBeUndefined();
  mockReader.releaseOnSignOut.mockResolvedValue({ success: true });
});
