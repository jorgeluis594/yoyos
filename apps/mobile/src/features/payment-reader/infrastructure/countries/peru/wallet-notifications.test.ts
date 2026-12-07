import { peruWalletNotifications } from "@mobile/features/payment-reader/infrastructure/countries/peru/wallet-notifications";
import { plinWithoutCode, whatsappMessage, yapePromotional, yapeWithCode } from "@mobile/features/payment-reader/infrastructure/countries/peru/wallet-notifications.fixtures";

const parse = peruWalletNotifications.parse;

test("parses the Yape fixture into amount 25.00, sender and code 482", () => {
  expect(parse(yapeWithCode)).toEqual({
    success: true,
    data: {
      id: yapeWithCode.id,
      provider: "yape",
      amount: { amount: 25, currency: "PEN" },
      senderName: "Lucía Quispe",
      code: "482",
      occurredAt: new Date(yapeWithCode.postedAt),
    },
  });
});

test("parses the Plin fixture without a code", () => {
  expect(parse(plinWithoutCode)).toEqual({
    success: true,
    data: {
      id: plinWithoutCode.id,
      provider: "plin",
      amount: { amount: 48.5, currency: "PEN" },
      senderName: "Carlos Mend",
      code: null,
      occurredAt: new Date(plinWithoutCode.postedAt),
    },
  });
});

test("ignores a promotional notification of the Yape app", () => {
  expect(parse(yapePromotional)).toEqual({ success: true, data: null });
});

test("ignores a notification of a package outside the allowlist", () => {
  expect(parse(whatsappMessage)).toEqual({ success: true, data: null });
});

test("lists only the Yape, BCP, Interbank and BBVA packages", () => {
  expect([...peruWalletNotifications.packages].sort()).toEqual(
    ["com.bcp.bank.bcp", "com.bcp.innovacxion.yapeapp", "pe.com.bbva.net", "pe.com.interbank.mobilebanking"].sort(),
  );
});

test("reads thousands separators and a Plin notice from another bank package", () => {
  const result = parse({ ...plinWithoutCode, packageName: "pe.com.interbank.mobilebanking", text: "Plin: Recibiste S/1,250.50 de Ana Ruiz." });
  expect(result).toMatchObject({ success: true, data: { provider: "plin", amount: { amount: 1250.5 }, senderName: "Ana Ruiz" } });
});

test("a Yape notice from a bank package or a Plin notice from the Yape app is ignored", () => {
  expect(parse({ ...yapeWithCode, packageName: "com.bcp.bank.bcp" })).toEqual({ success: true, data: null });
  expect(parse({ ...plinWithoutCode, packageName: "com.bcp.innovacxion.yapeapp" })).toEqual({ success: true, data: null });
});

test("fails with INVALID_AMOUNT when a payment text carries an amount that is not positive", () => {
  const result = parse({ ...yapeWithCode, text: "Llegó tu Yape de S/0.00 de Lucía Quispe. Cód: 482" });
  expect(result).toMatchObject({ success: false, error: { code: "INVALID_AMOUNT" } });
});

test("fails with INVALID_SENDER when the sender is longer than core accepts", () => {
  const result = parse({ ...yapeWithCode, text: `Llegó tu Yape de S/5.00 de ${"A".repeat(121)}. Cód: 482` });
  expect(result).toMatchObject({ success: false, error: { code: "INVALID_SENDER" } });
});

test("fails with INVALID_AMOUNT instead of reading a comma decimal mark as thousands", () => {
  for (const raw of ["25,50", "1,2,5", "1,25"]) {
    const result = parse({ ...yapeWithCode, text: `Llegó tu Yape de S/${raw} de Lucía Quispe. Cód: 482` });
    expect(result).toMatchObject({ success: false, error: { code: "INVALID_AMOUNT" } });
  }
});

test("parses a Yape notification without the final period, with and without a code", () => {
  expect(parse({ ...yapeWithCode, text: "Llegó tu Yape de S/25.00 de Lucía Quispe" })).toMatchObject({ success: true, data: { senderName: "Lucía Quispe", code: null } });
  expect(parse({ ...yapeWithCode, text: "Llegó tu Yape de S/25.00 de Lucía Quispe Cód: 482" })).toMatchObject({ success: true, data: { senderName: "Lucía Quispe", code: "482" } });
});

test("normalizes accents and whitespace before matching", () => {
  const text = "Llegó tu Yape de S/25.00 de Lucía Quispe.\nCód: 482".normalize("NFD");
  expect(parse({ ...yapeWithCode, text })).toMatchObject({ success: true, data: { amount: { amount: 25 }, senderName: "Lucía Quispe", code: "482" } });
});
