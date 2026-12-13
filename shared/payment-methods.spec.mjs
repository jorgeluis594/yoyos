import { expect, test } from "vitest";
import { paymentMethodNameKey, presetPaymentMethod } from "@shared/payment-methods";
import { walletProviderOfName } from "@shared/wallet-providers";

const wallet = (id, walletProvider, visibleToBuyers = true) => ({ id, kind: "digital_wallet", walletProvider, visibleToBuyers });
const transfer = (id, visibleToBuyers = true) => ({ id, kind: "bank_transfer", walletProvider: null, visibleToBuyers });
const cash = (id) => ({ id, kind: "cash", walletProvider: null, visibleToBuyers: false });
const approve = (noticeProvider) => ({ kind: "approve", noticeProvider });

test("presets the first method when recording a payment", () => {
  expect(presetPaymentMethod([cash("c"), wallet("w", "yape")], { kind: "record" })).toBe("c");
  expect(presetPaymentMethod([], { kind: "record" })).toBeNull();
});

test("presets the single wallet of the notice provider when approving", () => {
  const methods = [transfer("t"), wallet("rosa", "yape"), wallet("plin", "plin")];
  expect(presetPaymentMethod(methods, approve("yape"))).toBe("rosa");
  // A hidden wallet is still a current wallet of the provider.
  expect(presetPaymentMethod([transfer("t"), wallet("rosa", "yape", false)], approve("yape"))).toBe("rosa");
});

test("presets the first visible wallet or transfer when approving without a single notice wallet", () => {
  const twoYape = [cash("c"), wallet("hidden", "plin", false), transfer("t"), wallet("a", "yape"), wallet("b", "yape")];
  expect(presetPaymentMethod(twoYape, approve("yape"))).toBe("t");
  expect(presetPaymentMethod(twoYape, approve(null))).toBe("t");
  expect(presetPaymentMethod([wallet("a", "yape")], approve("plin"))).toBe("a");
});

test("presets nothing when approving in a company whose only methods are cash and a hidden transfer", () => {
  expect(presetPaymentMethod([cash("c"), transfer("t", false)], approve("yape"))).toBeNull();
});

test("never presets cash when approving", () => {
  expect(presetPaymentMethod([cash("c")], approve(null))).toBeNull();
  expect(presetPaymentMethod([cash("c"), wallet("w", "yape")], approve(null))).toBe("w");
});

test("treats «Yape rosa» and « yape  Rosa » as the same name key", () => {
  expect(paymentMethodNameKey("Yape rosa")).toBe(paymentMethodNameKey(" yape  Rosa "));
  expect(paymentMethodNameKey("Crédito Ñandú")).toBe("creditonandu");
  expect(paymentMethodNameKey("Yape rosa")).not.toBe(paymentMethodNameKey("Yape carla"));
});

test("derives the catalog wallet provider of a name ignoring case, accents and spaces", () => {
  expect(walletProviderOfName("Yape")).toBe("yape");
  expect(walletProviderOfName(" YAPÉ ")).toBe("yape");
  expect(walletProviderOfName(" y a p e ")).toBe("yape");
  expect(walletProviderOfName("Plin")).toBe("plin");
});

test("keeps «Yape QR» without catalog provider", () => {
  expect(walletProviderOfName("Yape QR")).toBeNull();
  expect(walletProviderOfName("")).toBeNull();
});
