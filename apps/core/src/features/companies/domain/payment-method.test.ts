import { expect, test } from "vitest";
import { buyerPaymentMethods, parseNewPaymentMethod, parsePaymentMethodChange, parseStoredPaymentMethod, paymentMethodDetails, withPlace } from "@core/src/features/companies/domain/payment-method";
import { paymentMethodNameKey } from "@shared/payment-methods";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const wallet = (changes: Record<string, unknown> = {}) => ({ id: id(1), kind: "digital_wallet", name: "Yape Rosa", visibleToBuyers: true, provider: "Yape", holder: "Rosa", imageId: id(9), ...changes });
const transfer = (changes: Record<string, unknown> = {}) => ({ id: id(2), kind: "bank_transfer", name: "BCP", visibleToBuyers: true, bank: "BCP", holder: "Rosa", accountNumber: "0012", cci: null, imageId: null, ...changes });
const cash = (changes: Record<string, unknown> = {}) => ({ id: id(3), kind: "cash", name: "Efectivo", ...changes });
const parsed = (input: unknown) => {
  const result = parseNewPaymentMethod(input);
  if (!result.success) throw new Error("Invalid fixture");
  return result.data;
};

test("builds a wallet whose provider Yape, typed with accents or spaces, records the catalog provider", () => {
  expect(parsed(wallet())).toMatchObject({ kind: "digital_wallet", walletProvider: "yape", provider: "Yape" });
  expect(parsed(wallet({ provider: " YAPÉ " }))).toMatchObject({ walletProvider: "yape" });
  expect(parsed(wallet({ provider: "p lin" }))).toMatchObject({ walletProvider: "plin" });
});

test("builds a wallet with provider «Yape QR» without catalog provider", () => {
  expect(parsed(wallet({ provider: "Yape QR" }))).toMatchObject({ walletProvider: null, provider: "Yape QR" });
});

test("treats «Yape rosa» and « yape  Rosa » as the same name key", () => {
  expect(paymentMethodNameKey(parsed(wallet({ name: "Yape rosa" })).name)).toBe(paymentMethodNameKey(parsed(wallet({ name: " yape  Rosa " })).name));
});

test("refuses a name longer than 40 characters after trimming", () => {
  expect(parseNewPaymentMethod(wallet({ name: `  ${"a".repeat(40)}  ` }))).toMatchObject({ success: true });
  expect(parseNewPaymentMethod(wallet({ name: "a".repeat(41) }))).toMatchObject({ success: false, error: { code: "INVALID_PAYMENT_METHOD" } });
  expect(parseNewPaymentMethod(wallet({ name: "   " }))).toMatchObject({ success: false, error: { code: "INVALID_PAYMENT_METHOD" } });
});

test("keeps a cash method hidden from buyers whatever the input says", () => {
  expect(parsed(cash({ visibleToBuyers: true }))).toEqual({ id: id(3), kind: "cash", name: "Efectivo" });
});

test("refuses a transfer without account number", () => {
  expect(parseNewPaymentMethod(transfer({ accountNumber: "" }))).toMatchObject({ success: false, error: { code: "INVALID_PAYMENT_METHOD" } });
  expect(parseNewPaymentMethod(transfer({ accountNumber: undefined }))).toMatchObject({ success: false });
});

test("refuses a wallet without image and unknown fields", () => {
  expect(parseNewPaymentMethod(wallet({ imageId: undefined }))).toMatchObject({ success: false });
  expect(parseNewPaymentMethod(wallet({ extra: 1 }))).toMatchObject({ success: false });
});

const update = (body: Record<string, unknown>) => ({ version: 1, ...Object.fromEntries(Object.entries(body).filter(([key]) => key !== "id")) });

test("refuses an update that changes the kind", () => {
  const current = withPlace(parsed(wallet()), 2);
  expect(parsePaymentMethodChange(current, update(transfer()))).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_KIND_CHANGED" } });
  const next = parsePaymentMethodChange(current, update(wallet({ name: "Yape Carla", provider: "Plin" })));
  expect(next).toMatchObject({ success: true, data: { id: current.id, name: "Yape Carla", walletProvider: "plin", position: 2, version: 2 } });
});

test("keeps the wallet's phone number when a change does not name it and clears it on null", () => {
  const current = withPlace(parsed(wallet({ phone: " 987 654 321 " })), 0);
  expect(current).toMatchObject({ phone: "987 654 321" });
  expect(parsePaymentMethodChange(current, update(wallet({ name: "Yape Carla" })))).toMatchObject({ success: true, data: { name: "Yape Carla", phone: "987 654 321" } });
  expect(parsePaymentMethodChange(current, update(wallet({ phone: "912 345 678" })))).toMatchObject({ success: true, data: { phone: "912 345 678" } });
  const cleared = parsePaymentMethodChange(current, update(wallet({ phone: null })));
  expect(cleared.success && cleared.data).not.toHaveProperty("phone");
});

test("stores and offers the wallet's phone number only when it has one", () => {
  const stored = (method: ReturnType<typeof withPlace>) => parseStoredPaymentMethod({ id: method.id, kind: "digital_wallet", name: method.name, visibleToBuyers: true, position: 0,
    walletProvider: "yape", imageId: id(9), version: 1, details: paymentMethodDetails(method) });
  const numbered = withPlace(parsed(wallet({ phone: "987 654 321" })), 0);
  const plain = withPlace(parsed(wallet()), 0);
  expect(stored(numbered)).toEqual({ success: true, data: numbered });
  expect(stored(plain)).toEqual({ success: true, data: plain });
  const urls = new Map([[id(9), "https://img.example/qr.png"]]);
  expect(buyerPaymentMethods([numbered], urls)).toMatchObject([{ phone: "987 654 321" }]);
  expect(buyerPaymentMethods([plain], urls)[0]).not.toHaveProperty("phone");
});

test("refuses a change written against another version than the stored one", () => {
  const current = withPlace(parsed(wallet()), 2, 3);
  expect(parsePaymentMethodChange(current, { ...update(wallet()), version: 2 })).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_CHANGED" } });
  expect(parsePaymentMethodChange(current, { ...update(wallet()), version: 3 })).toMatchObject({ success: true, data: { version: 4 } });
});

test("reads a stored row back and refuses invalid stored data", () => {
  const method = withPlace(parsed(transfer()), 0);
  const row = { id: method.id, kind: "bank_transfer", name: method.name, visibleToBuyers: true, position: 0, walletProvider: null, imageId: null, version: 1,
    details: paymentMethodDetails(method) };
  expect(parseStoredPaymentMethod(row)).toMatchObject({ success: true, data: { kind: "bank_transfer", bank: "BCP", accountNumber: "0012", cci: null } });
  expect(parseStoredPaymentMethod({ ...row, details: { bank: "BCP" } })).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
  expect(parseStoredPaymentMethod({ ...row, kind: "wallet" })).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
});

test("offers buyers only visible wallets and transfers in list order, without cash", () => {
  const methods = [withPlace(parsed(cash()), 0), withPlace(parsed(transfer({ id: id(4), name: "Interbank" })), 1), withPlace(parsed(wallet({ visibleToBuyers: false })), 2),
    withPlace(parsed(wallet({ id: id(5), name: "Yape Carla" })), 3), withPlace(parsed(transfer({ visibleToBuyers: false })), 4)];
  const offered = buyerPaymentMethods(methods, new Map([[id(9), "https://img/qr.png"]]));
  expect(offered.map((method) => method.name)).toEqual(["Interbank", "Yape Carla"]);
  expect(offered[1]).toMatchObject({ method: "digital_wallet", id: id(5), provider: "Yape", imageUrl: "https://img/qr.png" });
  expect(offered[0]).toMatchObject({ method: "bank_transfer", imageUrl: null });
});

test("leaves out a wallet whose QR image URL does not resolve", () => {
  const methods = [withPlace(parsed(wallet()), 0), withPlace(parsed(transfer()), 1)];
  expect(buyerPaymentMethods(methods, new Map()).map((method) => method.name)).toEqual(["BCP"]);
});

test("a card is never visible to buyers", () => {
  const row = { id: id(4), kind: "card", name: "Tarjeta", visibleToBuyers: false, position: 0, walletProvider: null, imageId: null, version: 1, details: {} };
  const stored = parseStoredPaymentMethod(row);
  if (!stored.success) throw new Error("Invalid fixture");
  expect(stored.data).not.toHaveProperty("visibleToBuyers");
  expect(buyerPaymentMethods([stored.data], new Map(), { includeHidden: true })).toEqual([]);
  expect(parseStoredPaymentMethod({ ...row, visibleToBuyers: true })).toMatchObject({ success: false });
});
