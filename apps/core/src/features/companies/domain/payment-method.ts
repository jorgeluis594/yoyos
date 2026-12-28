import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { paymentMethodNameMaxLength, paymentMethodNumberMaxLength, paymentMethodTextMaxLength } from "@shared/payment-methods";
import { walletProviderOfName, walletProviderSchema, type WalletProvider } from "@shared/wallet-providers";

export type CompanyId = string & { readonly __brand: "CompanyId" };
export type ImageId = string & { readonly __brand: "ImageId" };
export type PaymentMethodId = string & { readonly __brand: "PaymentMethodId" };
/** Trimmed, 1 to `paymentMethodNameMaxLength` characters. */
export type PaymentMethodName = string & { readonly __brand: "PaymentMethodName" };

type Common = Readonly<{ id: PaymentMethodId; name: PaymentMethodName; position: number; version: number }>;
export type DigitalWalletMethod = Common & Readonly<{ kind: "digital_wallet"; visibleToBuyers: boolean; provider: string; walletProvider: WalletProvider | null; holder: string; phone?: string; qrImageId: ImageId }>;
export type BankTransferMethod = Common & Readonly<{ kind: "bank_transfer"; visibleToBuyers: boolean; bank: string; holder: string; accountNumber: string; cci: string | null; imageId: ImageId | null }>;
export type CashMethod = Common & Readonly<{ kind: "cash" }>;
export type CardMethod = Common & Readonly<{ kind: "card" }>;
/** One entry of a company's list. Cash and card have no visibility field: they are never shown to buyers. */
export type PaymentMethod = DigitalWalletMethod | BankTransferMethod | CashMethod | CardMethod;
export type DeletedPaymentMethod = Readonly<{ id: PaymentMethodId; deletedAt: Date }>;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** A method not placed in the list yet. */
export type NewPaymentMethod = DistributiveOmit<PaymentMethod, "position" | "version">;

export type PaymentMethodsReadError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type PaymentMethodError = Readonly<{ code: "INVALID_PAYMENT_METHOD" | "PAYMENT_METHOD_KIND_CHANGED" | "PAYMENT_METHOD_CHANGED" | "INVALID_STORED_DATA"; message: string }>;
const invalid = (): Result<never, PaymentMethodError> => err({ code: "INVALID_PAYMENT_METHOD", message: "Invalid payment method" });

export function parsePaymentMethodName(value: unknown): Result<PaymentMethodName, PaymentMethodError> {
  const parsed = z.string().trim().min(1).max(paymentMethodNameMaxLength).safeParse(value);
  return parsed.success ? ok(parsed.data as PaymentMethodName) : invalid();
}

const name = z.string().trim().min(1).max(paymentMethodNameMaxLength);
const text80 = z.string().trim().min(1).max(paymentMethodTextMaxLength);
const text40 = z.string().trim().min(1).max(paymentMethodNumberMaxLength);
const wallet = { kind: z.literal("digital_wallet"), name, visibleToBuyers: z.boolean(), provider: text80, holder: text80, phone: text40.nullable().optional(), imageId: z.uuid() };
const transfer = { kind: z.literal("bank_transfer"), name, visibleToBuyers: z.boolean(), bank: text80, holder: text80, accountNumber: text40, cci: text40.nullable(), imageId: z.uuid().nullable() };
const cash = { kind: z.literal("cash"), name };
const card = { kind: z.literal("card"), name };
/** The bodies the domain accepts: the same shapes as the contract between applications, which the domain does not import. */
const newBody = z.discriminatedUnion("kind", [z.strictObject({ id: z.uuid(), ...wallet }), z.strictObject({ id: z.uuid(), ...transfer }), z.strictObject({ id: z.uuid(), ...cash }), z.strictObject({ id: z.uuid(), ...card })]);
const version = z.number().int().positive();
const changeBody = z.discriminatedUnion("kind", [z.strictObject({ version, ...wallet }), z.strictObject({ version, ...transfer }), z.strictObject({ version, ...cash }), z.strictObject({ version, ...card })]);
type Body = z.infer<typeof changeBody> | z.infer<typeof newBody>;

/** The method a body describes, without place; cash and card are hidden whatever the body says and a wallet's catalog provider comes from its «Proveedor». */
function methodOfBody(id: PaymentMethodId, body: Body): NewPaymentMethod {
  const name = body.name as PaymentMethodName;
  switch (body.kind) {
    case "digital_wallet":
      return { id, kind: body.kind, name, visibleToBuyers: body.visibleToBuyers, provider: body.provider, walletProvider: walletProviderOfName(body.provider),
        holder: body.holder, ...(body.phone ? { phone: body.phone } : {}), qrImageId: body.imageId as ImageId };
    case "bank_transfer":
      return { id, kind: body.kind, name, visibleToBuyers: body.visibleToBuyers, bank: body.bank, holder: body.holder, accountNumber: body.accountNumber,
        cci: body.cci, imageId: body.imageId as ImageId | null };
    case "cash":
    case "card": return { id, kind: body.kind, name };
  }
}

/** A cash or card body may carry a visibility: it is ignored, never refused. */
const withoutCashVisibility = (value: unknown): unknown =>
  typeof value === "object" && value !== null && "kind" in value && (value.kind === "cash" || value.kind === "card") && "visibleToBuyers" in value
    ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== "visibleToBuyers")) : value;

export function parseNewPaymentMethod(value: unknown): Result<NewPaymentMethod, PaymentMethodError> {
  const parsed = newBody.safeParse(withoutCashVisibility(value));
  return parsed.success ? ok(methodOfBody(parsed.data.id as PaymentMethodId, parsed.data)) : invalid();
}

export function withPlace(method: NewPaymentMethod, position: number, version = 1): PaymentMethod {
  return { ...method, position, version };
}

/** The edited method: same id, place and kind, next version. A body written against another version than the stored one is refused. */
export function parsePaymentMethodChange(current: PaymentMethod, value: unknown): Result<PaymentMethod, PaymentMethodError> {
  const parsed = changeBody.safeParse(withoutCashVisibility(value));
  if (!parsed.success) return invalid();
  if (parsed.data.kind !== current.kind) return err({ code: "PAYMENT_METHOD_KIND_CHANGED", message: "The kind of a payment method cannot change" });
  if (parsed.data.version !== current.version) return err({ code: "PAYMENT_METHOD_CHANGED", message: "The payment method changed since it was read" });
  // A client that does not know the number sends no key: the stored number stays. `null` clears it.
  const body = parsed.data.kind === "digital_wallet" && parsed.data.phone === undefined && current.kind === "digital_wallet"
    ? { ...parsed.data, phone: current.phone } : parsed.data;
  return ok(withPlace(methodOfBody(current.id, body), current.position, current.version + 1));
}

const text = z.string().min(1);
const details = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("digital_wallet"), provider: text, holder: text, phone: text.optional() }),
  z.strictObject({ kind: z.literal("bank_transfer"), bank: text, holder: text, accountNumber: text, cci: text.nullable() }),
  z.strictObject({ kind: z.literal("cash") }),
  z.strictObject({ kind: z.literal("card") }),
]);
const storedRow = z.object({ id: z.uuid(), kind: z.enum(["digital_wallet", "bank_transfer", "cash", "card"]), name: z.string().min(1).max(80), visibleToBuyers: z.boolean(),
  position: z.number().int().nonnegative(), walletProvider: walletProviderSchema.nullable(), imageId: z.uuid().nullable(), version: z.number().int().positive(), details: z.unknown() });

/** The text data of a kind as stored in `details`. */
export function paymentMethodDetails(method: PaymentMethod | NewPaymentMethod): Readonly<Record<string, string | null>> & Readonly<{ kind: PaymentMethod["kind"] }> {
  switch (method.kind) {
    case "digital_wallet": return { kind: method.kind, provider: method.provider, holder: method.holder, ...(method.phone ? { phone: method.phone } : {}) };
    case "bank_transfer": return { kind: method.kind, bank: method.bank, holder: method.holder, accountNumber: method.accountNumber, cci: method.cci };
    case "cash":
    case "card": return { kind: method.kind };
  }
}

const storedInvalid = (): Result<never, PaymentMethodError> => err({ code: "INVALID_STORED_DATA", message: "Invalid stored payment method" });

/** A stored row as a method; the kind column, the image and the details must agree. */
export function parseStoredPaymentMethod(value: unknown): Result<PaymentMethod, PaymentMethodError> {
  const row = storedRow.safeParse(value);
  if (!row.success) return storedInvalid();
  const data = details.safeParse(row.data.details === null || typeof row.data.details !== "object" ? undefined : { kind: row.data.kind, ...row.data.details });
  if (!data.success || data.data.kind !== row.data.kind) return storedInvalid();
  const common = { id: row.data.id as PaymentMethodId, name: row.data.name as PaymentMethodName, position: row.data.position, version: row.data.version };
  const stored = data.data;
  switch (stored.kind) {
    case "digital_wallet":
      return row.data.imageId === null ? storedInvalid()
        : ok({ ...common, kind: stored.kind, visibleToBuyers: row.data.visibleToBuyers, provider: stored.provider, walletProvider: row.data.walletProvider, holder: stored.holder,
          ...(stored.phone ? { phone: stored.phone } : {}), qrImageId: row.data.imageId as ImageId });
    case "bank_transfer":
      return row.data.walletProvider !== null ? storedInvalid()
        : ok({ ...common, kind: stored.kind, visibleToBuyers: row.data.visibleToBuyers, bank: stored.bank, holder: stored.holder, accountNumber: stored.accountNumber,
          cci: stored.cci, imageId: row.data.imageId as ImageId | null });
    case "cash":
    case "card":
      return row.data.walletProvider !== null || row.data.imageId !== null || row.data.visibleToBuyers ? storedInvalid() : ok({ ...common, kind: stored.kind });
  }
}

/** What the checkout and the store show of a method; the id and name let the buyer tell several wallets or transfers apart. */
export type BuyerPaymentMethod =
  | Readonly<{ id: PaymentMethodId; name: PaymentMethodName; method: "digital_wallet"; provider: string; holder: string; phone?: string; imageUrl: string }>
  | Readonly<{ id: PaymentMethodId; name: PaymentMethodName; method: "bank_transfer"; bank: string; holder: string; accountNumber: string; cci: string | null; imageUrl: string | null }>;

/** Visible wallets and transfers in list order; a wallet whose QR image URL did not resolve is left out, a transfer keeps a null image URL. */
/** `includeHidden` keeps the methods hidden from buyers: a private design's checkout names its own methods by id. Cash and card are never offered. */
export function buyerPaymentMethods(methods: readonly PaymentMethod[], urls: ReadonlyMap<string, string>, options: Readonly<{ includeHidden?: boolean }> = {}): readonly BuyerPaymentMethod[] {
  return methods.flatMap((method): BuyerPaymentMethod[] => {
    if (method.kind === "cash" || method.kind === "card" || (!method.visibleToBuyers && !options.includeHidden)) return [];
    if (method.kind === "bank_transfer") {
      return [{ id: method.id, name: method.name, method: method.kind, bank: method.bank, holder: method.holder, accountNumber: method.accountNumber, cci: method.cci,
        imageUrl: method.imageId ? urls.get(method.imageId) ?? null : null }];
    }
    const imageUrl = urls.get(method.qrImageId);
    return imageUrl ? [{ id: method.id, name: method.name, method: method.kind, provider: method.provider, holder: method.holder,
      ...(method.phone ? { phone: method.phone } : {}), imageUrl }] : [];
  });
}

/** What a payment copies from a method when it is recorded with it; the orders feature turns it into its snapshot. */
export type PaymentMethodSource = Readonly<{ id: PaymentMethodId; name: string }> & (
  | Readonly<{ kind: "digital_wallet"; provider: string; holder: string; walletProvider: WalletProvider | null }>
  | Readonly<{ kind: "bank_transfer"; bank: string; holder: string; accountNumber: string; cci: string | null }>
  | Readonly<{ kind: "cash" }>
  | Readonly<{ kind: "card" }>);

export function paymentMethodSource(method: PaymentMethod): PaymentMethodSource {
  switch (method.kind) {
    case "digital_wallet": return { id: method.id, name: method.name, kind: method.kind, provider: method.provider, holder: method.holder, walletProvider: method.walletProvider };
    case "bank_transfer": return { id: method.id, name: method.name, kind: method.kind, bank: method.bank, holder: method.holder, accountNumber: method.accountNumber, cci: method.cci };
    case "cash":
    case "card": return { id: method.id, name: method.name, kind: method.kind };
  }
}
