/** What a buyer reads about a payment method the store offers: the wallet's provider or the transfer's bank, never numbers or images. */
export type PaymentMethodName = Readonly<{ kind: "wallet"; provider: string }> | Readonly<{ kind: "transfer"; bank: string }>;
