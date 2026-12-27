import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { request } from "@mobile/composition/auth";
import { isOnline } from "@mobile/shared/infrastructure/is-online";
import { keptCharges } from "@mobile/features/in-store-sales/kept-charge-composition";
import { createSaleApi } from "@mobile/features/in-store-sales/infrastructure/sale-api";
import { createVoucherPreference } from "@mobile/features/in-store-sales/infrastructure/voucher-preference";

export const saleApi = createSaleApi(request);
export { keptCharges };
export const voucherPreference = createVoucherPreference(SecureStore);

/** What charging, resuming and discarding need; the screen adds when the app last came back. */
export const chargeDependencies = {
  isOnline, readKept: keptCharges.read, keep: keptCharges.keep, forget: keptCharges.forget,
  send: saleApi.send, readSale: saleApi.readSale, requestVoucher: saleApi.requestVoucher,
  clock: () => Date.now(), wait: (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }),
};
export const newId = () => Crypto.randomUUID();
