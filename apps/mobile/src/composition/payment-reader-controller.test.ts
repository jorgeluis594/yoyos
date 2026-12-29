import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";
import { isPaymentReaderOffered, paymentReaderControllerFor } from "./payment-reader-controller";

jest.mock("expo", () => ({ requireOptionalNativeModule: jest.fn() }));
jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock("./auth", () => ({ request: jest.fn() }));
jest.mock("./reader-account-hooks", () => ({ bindReaderAccountHooks: jest.fn() }));

const platform = (os: "android" | "ios") => Object.defineProperty(Platform, "OS", { value: os, configurable: true });
const nativeModule = requireOptionalNativeModule as jest.Mock;

beforeEach(() => nativeModule.mockReturnValue({}));

test("offers the reader on Android for a company in Peru", () => {
  platform("android");
  expect(isPaymentReaderOffered("PE")).toBe(true);
});

test("hides the reader on iPhone", () => {
  platform("ios");
  expect(isPaymentReaderOffered("PE")).toBe(false);
});

test("hides the reader for a company outside Peru", () => {
  platform("android");
  expect(isPaymentReaderOffered("US")).toBe(false);
});

test("hides the reader in an Android build without the native module", () => {
  platform("android");
  nativeModule.mockReturnValue(null);
  expect(isPaymentReaderOffered("PE")).toBe(false);
  expect(paymentReaderControllerFor({ accountKey: "user:company", country: "PE" })).toBeNull();
});
