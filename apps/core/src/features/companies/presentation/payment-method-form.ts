import { createPaymentMethodSchema, updatePaymentMethodSchema, paymentMethodNameMaxLength, type WebPaymentMethodResponse } from "@shared/contracts/payment-methods";
import { isBuyerFacingKind } from "@shared/payment-methods";
import { canSaveWalletQr, walletQrBlockReason, walletQrImageId, type WalletQrState } from "./wallet-qr-field";

export type PaymentMethodKind = WebPaymentMethodResponse["kind"];

/** What the seller typed in the add / edit dialog. Texts are kept as typed; they are trimmed when sent. */
export type PaymentMethodForm = Readonly<{
  kind: PaymentMethodKind;
  name: string;
  /** Once the seller edits «Nombre» herself it stops copying the provider or the bank. */
  nameEdited: boolean;
  visibleToBuyers: boolean;
  provider: string;
  holder: string;
  /** The wallet's phone number; optional. */
  phone: string;
  bank: string;
  accountNumber: string;
  cci: string;
  bankImageId: string;
}>;

export type TextField = "name" | "provider" | "holder" | "phone" | "bank" | "accountNumber" | "cci";
export type FormErrorField = "name" | "provider" | "holder" | "qr" | "bank" | "accountNumber";
export type FormErrorKey = "nameRequired" | "nameTaken" | "qrMissing" | "qrInvalid" | "providerRequired" | "holderRequired" | "bankRequired" | "accountRequired";
export type FormErrors = Partial<Record<FormErrorField, FormErrorKey>>;

const blank = { name: "", provider: "", holder: "", phone: "", bank: "", accountNumber: "", cci: "", bankImageId: "" };

/** `defaultName` is what cash and card start with; the other kinds copy their provider or bank. */
export function emptyForm(kind: PaymentMethodKind, defaultName: string): PaymentMethodForm {
  return { ...blank, kind, name: kind === "cash" || kind === "card" ? defaultName : "", nameEdited: false, visibleToBuyers: true };
}

export function formOfMethod(method: WebPaymentMethodResponse): PaymentMethodForm {
  const base = { ...blank, kind: method.kind, name: method.name, nameEdited: true, visibleToBuyers: true };
  if (method.kind === "digital_wallet") return { ...base, visibleToBuyers: method.visibleToBuyers, provider: method.provider, holder: method.holder, phone: method.phone ?? "" };
  if (method.kind === "bank_transfer") return { ...base, visibleToBuyers: method.visibleToBuyers, bank: method.bank, holder: method.holder,
    accountNumber: method.accountNumber, cci: method.cci ?? "", bankImageId: method.image?.id ?? "" };
  return base;
}

const clampName = (name: string) => name.slice(0, paymentMethodNameMaxLength);

/** Typing in a field. While adding, the provider (wallet) or the bank (transfer) is copied into «Nombre» until she edits it. */
export function typeInField(form: PaymentMethodForm, field: TextField, value: string, adding: boolean): PaymentMethodForm {
  if (field === "name") return { ...form, name: value, nameEdited: true };
  const next = { ...form, [field]: value };
  const copies = adding && !form.nameEdited && ((field === "provider" && form.kind === "digital_wallet") || (field === "bank" && form.kind === "bank_transfer"));
  return copies ? { ...next, name: clampName(value) } : next;
}

/** Another type while adding: the typed data of the previous type is dropped; a name she wrote stays. */
export function changeKind(form: PaymentMethodForm, kind: PaymentMethodKind, defaultName: string): PaymentMethodForm {
  const fresh = emptyForm(kind, defaultName);
  return form.nameEdited ? { ...fresh, name: form.name, nameEdited: true, visibleToBuyers: form.visibleToBuyers } : { ...fresh, visibleToBuyers: form.visibleToBuyers };
}

export const isFormDirty = (form: PaymentMethodForm, initial: PaymentMethodForm, qr: WalletQrState, initialQrImageId: string): boolean =>
  JSON.stringify(form) !== JSON.stringify(initial) || (form.kind === "digital_wallet" && walletQrImageId(qr) !== initialQrImageId);

export const formFocusOrder: readonly FormErrorField[] = ["name", "provider", "holder", "qr", "bank", "accountNumber"];

/** Required data per kind; messages are i18n keys of `paymentMethods.errors`. */
export function validateForm(form: PaymentMethodForm, qr: WalletQrState): FormErrors {
  const errors: FormErrors = {};
  const empty = (value: string) => value.trim() === "";
  if (empty(form.name)) errors.name = "nameRequired";
  if (form.kind === "digital_wallet") {
    if (empty(form.provider)) errors.provider = "providerRequired";
    if (empty(form.holder)) errors.holder = "holderRequired";
    const blocked = walletQrBlockReason({ offered: true, state: qr });
    if (blocked) errors.qr = blocked === "invalid" ? "qrInvalid" : "qrMissing";
  }
  if (form.kind === "bank_transfer") {
    if (empty(form.bank)) errors.bank = "bankRequired";
    if (empty(form.holder)) errors.holder = "holderRequired";
    if (empty(form.accountNumber)) errors.accountNumber = "accountRequired";
  }
  return errors;
}

export const firstErrorField = (errors: FormErrors): FormErrorField | null => formFocusOrder.find((field) => errors[field]) ?? null;

/** A wallet's QR that is still uploading or being checked holds the save back. */
export const qrIsBusy = (qr: WalletQrState): boolean => qr.status === "uploading" || qr.status === "checking";

type Parsed<T> = { ok: true; request: T } | { ok: false };

function payload(form: PaymentMethodForm, qr: WalletQrState) {
  const text = (value: string) => value.trim();
  if (form.kind === "digital_wallet") return { kind: form.kind, name: text(form.name), visibleToBuyers: form.visibleToBuyers, provider: text(form.provider),
    holder: text(form.holder), phone: text(form.phone) || null, imageId: walletQrImageId(qr) };
  if (form.kind === "bank_transfer") return { kind: form.kind, name: text(form.name), visibleToBuyers: form.visibleToBuyers, bank: text(form.bank), holder: text(form.holder),
    accountNumber: text(form.accountNumber), cci: text(form.cci) || null, imageId: form.bankImageId || null };
  return { kind: form.kind, name: text(form.name) };
}

export function toCreateRequest(form: PaymentMethodForm, qr: WalletQrState, id: string): Parsed<ReturnType<typeof createPaymentMethodSchema.parse>> {
  const parsed = createPaymentMethodSchema.safeParse({ id, ...payload(form, qr) });
  return parsed.success ? { ok: true, request: parsed.data } : { ok: false };
}

export function toUpdateRequest(form: PaymentMethodForm, qr: WalletQrState, version: number): Parsed<ReturnType<typeof updatePaymentMethodSchema.parse>> {
  const parsed = updatePaymentMethodSchema.safeParse({ version, ...payload(form, qr) });
  return parsed.success ? { ok: true, request: parsed.data } : { ok: false };
}

export { canSaveWalletQr };

/** Row detail: the holder of a wallet, the bank and the last 4 digits of a transfer's account. */
export function methodDetail(method: WebPaymentMethodResponse): { kind: "holder"; holder: string } | { kind: "account"; bank: string; last4: string } | null {
  if (method.kind === "digital_wallet") return { kind: "holder", holder: method.holder };
  if (method.kind === "bank_transfer") return { kind: "account", bank: method.bank, last4: method.accountNumber.slice(-4) };
  return null;
}

/** The checkout shows only visible wallets and transfers; cash and card never. */
export const buyersSeeNothing = (methods: readonly WebPaymentMethodResponse[]): boolean =>
  methods.length > 0 && !methods.some((method) => isBuyerFacingKind(method.kind) && "visibleToBuyers" in method && method.visibleToBuyers);

export function move(methods: readonly WebPaymentMethodResponse[], id: string, to: number): WebPaymentMethodResponse[] {
  const from = methods.findIndex((method) => method.id === id);
  if (from < 0 || to < 0 || to >= methods.length || from === to) return [...methods];
  const next = [...methods];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return next;
}
