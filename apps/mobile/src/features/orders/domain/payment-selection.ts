import { presetPaymentMethod, type PresetContext } from "@shared/payment-methods";
import { choiceOfPayment, defaultPaymentChoice, paymentFromChoice, walletProviderLabel, type PaymentChoice } from "@shared/wallet-providers";
import type { PaymentSelection } from "@mobile/features/orders/domain/order-draft";
import { catalogApplies, type ChoosablePaymentMethod, type PaymentChoiceState } from "@mobile/features/orders/domain/payment-method-choice";

export const selectionOfMethod = (method: ChoosablePaymentMethod): PaymentSelection => ({ paymentMethodId: method.id, methodName: method.name });
export const selectionOfCatalogChoice = (choice: PaymentChoice): PaymentSelection => paymentFromChoice(choice);

/**
 * The method a payment form starts with, or null while the list is unknown or when nothing applies.
 * A known-empty list starts with the first catalog choice, as before the list existed.
 */
export function presetSelection(state: PaymentChoiceState, context: PresetContext): PaymentSelection | null {
  if (state.kind !== "loaded") return null;
  if (catalogApplies(state)) return selectionOfCatalogChoice(defaultPaymentChoice);
  const id = presetPaymentMethod(state.methods, context);
  const method = state.methods.find(candidate => candidate.id === id);
  return method ? selectionOfMethod(method) : null;
}

/** The selection still valid for this list: a listed method must still be in it, a catalog choice only while the list is empty. */
export function selectionInList(state: PaymentChoiceState, selection: PaymentSelection | null): PaymentSelection | null {
  if (!selection || state.kind !== "loaded") return null;
  if (selection.paymentMethodId !== undefined) return state.methods.some(method => method.id === selection.paymentMethodId) ? selection : null;
  return catalogApplies(state) ? selection : null;
}

/** The name a draft payment row shows: the method's name, or today's label for a catalog payment. */
export function draftPaymentLabel(t: (key: "wallet" | "bankTransfer" | "paymentMethod") => string, payment: PaymentSelection, state: PaymentChoiceState): string {
  if (payment.paymentMethodId === undefined) {
    const choice = choiceOfPayment(payment);
    return choice === null ? t("wallet") : choice === "bank_transfer" ? t("bankTransfer") : walletProviderLabel(choice);
  }
  const listed = state.kind === "loaded" ? state.methods.find(method => method.id === payment.paymentMethodId) : undefined;
  return payment.methodName ?? listed?.name ?? t("paymentMethod");
}
