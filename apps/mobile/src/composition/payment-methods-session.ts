import * as SecureStore from "expo-secure-store";
import { createPaymentMethodsCache } from "@mobile/features/orders/infrastructure/payment-methods-cache";

/** The phone's copy of each company's payment methods; it needs no account, so sign-out can reach it before any order screen opens. */
export const paymentMethodsCache = createPaymentMethodsCache(SecureStore);

const companies = new Set<string>();
let clearMemory: (() => Promise<void>) | null = null;

/** Bound by the orders composition, which owns the in-memory list. */
export function bindPaymentMethodsMemory(clear: () => Promise<void>): void {
  clearMemory = clear;
}

/** The company the signed-in seller works in, so sign-out knows which copy to delete. */
export function rememberPaymentMethodsCompany(companyId: string): void {
  companies.add(companyId);
}

/** Sign-out: memory and every remembered company's copy are deleted. */
export async function forgetPaymentMethods(): Promise<void> {
  const known = [...companies];
  companies.clear();
  await Promise.allSettled([clearMemory?.(), ...known.map(companyId => paymentMethodsCache.clear(companyId))]);
}
