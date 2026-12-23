import type { WebPaymentMethodResponse } from "@shared/contracts/payment-methods";
import { presetPaymentMethod, type PresetContext } from "@shared/payment-methods";
import { defaultPaymentChoice, paymentChoices, paymentFromChoice, walletProviderLabel, type PaymentChoice, type WalletProvider } from "@shared/wallet-providers";

/** The company's «Medio de pago» list as the seller's browser knows it: never guessed, so loading and unreadable are states of their own. */
export type PaymentMethodsState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "unavailable"; retry: () => void }>
  | Readonly<{ kind: "ready"; methods: readonly WebPaymentMethodResponse[] }>;

/** A list that loaded and is empty: the sale offers the country catalog. */
export const emptyPaymentMethods: PaymentMethodsState = { kind: "ready", methods: [] };

/** What a payment names as its method: a method of the company's list, or the catalog shape of a company with no methods. */
export type PaymentChoiceFields =
  | Readonly<{ paymentMethodId: string; method?: undefined; walletProvider?: undefined }>
  | Readonly<{ paymentMethodId?: undefined; method: "digital_wallet" | "bank_transfer"; walletProvider?: WalletProvider }>;

export type PaymentChoiceOption = Readonly<{ key: string; label: string; fields: PaymentChoiceFields }>;

/** The select value of a choice: the method's id, or the catalog choice. */
export function choiceKey(fields: PaymentChoiceFields): string {
  if (fields.paymentMethodId !== undefined) return fields.paymentMethodId;
  return fields.method === "bank_transfer" ? "bank_transfer" : fields.walletProvider ?? "digital_wallet";
}

const catalogFields = (choice: PaymentChoice): PaymentChoiceFields => paymentFromChoice(choice);

/** The choices a ready list offers: its methods in order, or the catalog while it is empty. Null while the list is loading or unreadable. */
export function choiceOptions(state: PaymentMethodsState, bankTransferLabel: string): readonly PaymentChoiceOption[] | null {
  if (state.kind !== "ready") return null;
  if (state.methods.length > 0) return state.methods.map((method) => ({ key: method.id, label: method.name, fields: { paymentMethodId: method.id } }));
  return paymentChoices.map((choice) => ({ key: choice, label: choice === "bank_transfer" ? bankTransferLabel : walletProviderLabel(choice), fields: catalogFields(choice) }));
}

/** The choice a form opens with; null when nothing is known yet or an approval has nothing to preset. */
export function presetChoice(state: PaymentMethodsState, context: PresetContext): PaymentChoiceFields | null {
  if (state.kind !== "ready") return null;
  if (state.methods.length === 0) return context.kind === "record" ? catalogFields(defaultPaymentChoice) : null;
  const id = presetPaymentMethod(state.methods, context);
  return id === null ? null : { paymentMethodId: id };
}

/** The fields a request carries for the choice: `paymentMethodId`, or the catalog shape. */
export function choiceRequestFields(fields: PaymentChoiceFields): Record<string, string> {
  if (fields.paymentMethodId !== undefined) return { paymentMethodId: fields.paymentMethodId };
  return { method: fields.method, ...(fields.walletProvider ? { walletProvider: fields.walletProvider } : {}) };
}

/** Whether a form can save a payment: the list is ready and the choice is one of its options. */
export function choiceIsOffered(state: PaymentMethodsState, fields: PaymentChoiceFields | null, bankTransferLabel: string): boolean {
  const options = choiceOptions(state, bankTransferLabel);
  return options !== null && fields !== null && options.some((option) => option.key === choiceKey(fields));
}
